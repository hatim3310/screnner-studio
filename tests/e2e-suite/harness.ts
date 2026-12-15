import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import { chromium, type Browser, type BrowserContext, type Locator, type Page } from 'playwright';
import { E2E_CONFIG, type E2EViewport } from '../../playwright.e2e.config.js';
import { startFixtureServer, type FixtureServerHandle } from './fixtures.js';

export function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(`Assertion failed: ${message}`);
  }
}

export function assertEqual<T>(actual: T, expected: T, message: string): void {
  if (actual !== expected) {
    throw new Error(`${message} (expected: ${String(expected)}, actual: ${String(actual)})`);
  }
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function allocateFreePort(forbidden: ReadonlySet<number> = new Set([E2E_CONFIG.devClientPort])): Promise<number> {
  for (let i = 0; i < 10; i += 1) {
    const port = await new Promise<number>((resolve, reject) => {
      const srv = net.createServer();
      srv.unref();
      srv.on('error', reject);
      srv.listen(0, '127.0.0.1', () => {
        const addr = srv.address();
        if (!addr || typeof addr === 'string') {
          srv.close(() => reject(new Error('Failed to allocate free loopback port.')));
          return;
        }
        const chosen = addr.port;
        srv.close((err) => {
          if (err) reject(err);
          else resolve(chosen);
        });
      });
    });
    if (!forbidden.has(port)) {
      return port;
    }
  }
  throw new Error('Could not allocate an allowed free loopback port.');
}

export interface ScrennerServerHandle {
  readonly port: number;
  readonly baseUrl: string;
  readonly dataDir: string;
  readonly capturesDir: string;
  readonly tokenFilePath: string;
  readonly bootstrapUrl: string;
  unlockToken: string;
  refreshUnlockTokenFromDisk(): string;
  stop(): Promise<void>;
}

function readOptionalFile(filePath: string): string {
  try {
    return fs.readFileSync(filePath, 'utf8').trim();
  } catch {
    return '';
  }
}

function getLatestTsMtime(dirPath: string): number {
  if (!fs.existsSync(dirPath)) return 0;
  let latest = 0;
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      latest = Math.max(latest, getLatestTsMtime(fullPath));
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      latest = Math.max(latest, fs.statSync(fullPath).mtimeMs);
    }
  }
  return latest;
}

function killChildProcessTree(child: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve();
      return;
    }

    let settled = false;
    const finish = (): void => {
      if (!settled) {
        settled = true;
        resolve();
      }
    };

    child.once('exit', finish);
    try {
      child.kill('SIGTERM');
    } catch {
      finish();
      return;
    }

    setTimeout(() => {
      if (settled) return;
      if (process.platform === 'win32' && child.pid) {
        try {
          execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
        } catch {
          // Process may have already exited
        }
      } else {
        try {
          child.kill('SIGKILL');
        } catch {
          // Ignore
        }
      }
      setTimeout(finish, 300);
    }, 3500);
  });
}

export async function startScrennerServer(
  projectRoot: string,
  forbiddenPorts: ReadonlySet<number> = new Set([E2E_CONFIG.devClientPort]),
): Promise<ScrennerServerHandle> {
  const clientIndex = path.join(projectRoot, 'dist-client', 'index.html');
  if (!fs.existsSync(clientIndex)) {
    throw new Error(
      `Missing built client bundle at ${clientIndex}. Run "npm run build:client" before running the E2E suite.`,
    );
  }

  const distServerEntry = path.join(projectRoot, 'dist-server', 'server', 'index.js');
  const tsxCli = path.join(projectRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs');

  let useDistServer = false;
  if (process.env.SCRENNER_E2E_USE_TSX !== '1' && fs.existsSync(distServerEntry)) {
    const distMtime = fs.statSync(distServerEntry).mtimeMs;
    const srcMtime = Math.max(
      getLatestTsMtime(path.join(projectRoot, 'server')),
      getLatestTsMtime(path.join(projectRoot, 'shared')),
    );
    useDistServer = distMtime >= srcMtime;
  }

  if (!useDistServer && !fs.existsSync(tsxCli)) {
    throw new Error(`Missing tsx CLI at ${tsxCli}. Run "npm install" first.`);
  }

  let lastError: Error | null = null;

  for (let attempt = 0; attempt < E2E_CONFIG.retryPortAttempts; attempt += 1) {
    const port = await allocateFreePort(forbiddenPorts);
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'screnner-e2e-suite-'));
    const capturesDir = path.join(dataDir, 'captures');
    const tokenFilePath = path.join(dataDir, 'session.token');
    const bootstrapFilePath = path.join(dataDir, 'bootstrap.url');

    let stdoutBuf = '';
    let stderrBuf = '';
    let exitedEarly = false;
    let exitCode: number | null = null;

    const launchArgs = useDistServer ? [distServerEntry] : [tsxCli, 'server/index.ts'];
    const child = spawn(process.execPath, launchArgs, {
      cwd: projectRoot,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        SCRENNER_PORT: String(port),
        SCRENNER_DATA_DIR: dataDir,
        NODE_ENV: 'production',
      },
    });

    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBuf += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderrBuf += chunk.toString('utf8');
    });
    child.once('exit', (code) => {
      exitedEarly = true;
      exitCode = code;
    });

    const baseUrl = `http://127.0.0.1:${port}`;
    const deadline = Date.now() + E2E_CONFIG.timeouts.serverStartMs;
    let ready = false;

    while (Date.now() < deadline) {
      if (exitedEarly) break;
      try {
        const res = await fetch(`${baseUrl}/api/auth/status`, {
          headers: { Host: `127.0.0.1:${port}` },
        });
        if (res.status === 200) {
          ready = true;
          break;
        }
      } catch {
        // Server still booting
      }
      await delay(E2E_CONFIG.timeouts.pollIntervalMs);
    }

    if (ready) {
      const bootstrapMatch = /One-Time Open\s*:\s*(\S+)/.exec(stdoutBuf);
      const tokenMatch = /Session Token\s*:\s*(\S+)/.exec(stdoutBuf);

      const bootstrapUrl = bootstrapMatch?.[1] ?? readOptionalFile(bootstrapFilePath);
      let unlockToken = tokenMatch?.[1] ?? readOptionalFile(tokenFilePath);

      if (!bootstrapUrl || !unlockToken) {
        await killChildProcessTree(child);
        fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
        throw new Error(
          `Server started on port ${port} but failed to extract bootstrapUrl/unlockToken.\nSTDOUT:\n${stdoutBuf}\nSTDERR:\n${stderrBuf}`,
        );
      }

      return {
        port,
        baseUrl,
        dataDir,
        capturesDir,
        tokenFilePath,
        bootstrapUrl,
        get unlockToken(): string {
          return unlockToken;
        },
        set unlockToken(next: string) {
          unlockToken = next;
        },
        refreshUnlockTokenFromDisk(): string {
          const fromDisk = readOptionalFile(tokenFilePath);
          if (fromDisk) unlockToken = fromDisk;
          return unlockToken;
        },
        async stop(): Promise<void> {
          await killChildProcessTree(child);
          fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
        },
      };
    }

    await killChildProcessTree(child);
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });

    const isAddrInUse = stderrBuf.includes('EADDRINUSE') || stdoutBuf.includes('EADDRINUSE');
    lastError = new Error(
      `Server failed to start on port ${port} (exit=${String(exitCode)}).\nSTDOUT:\n${stdoutBuf}\nSTDERR:\n${stderrBuf}`,
    );
    if (!isAddrInUse) {
      throw lastError;
    }
  }

  throw lastError ?? new Error('Failed to start SCRENNER server.');
}

export async function withIsolatedServer<T>(
  projectRoot: string,
  forbiddenPorts: ReadonlySet<number>,
  fn: (server: ScrennerServerHandle) => Promise<T>,
): Promise<T> {
  const srv = await startScrennerServer(projectRoot, forbiddenPorts);
  try {
    return await fn(srv);
  } finally {
    await srv.stop();
  }
}

export interface ApiSession {
  readonly baseUrl: string;
  readonly port: number;
  readonly cookie: string;
  csrfToken: string;
}

export interface ApiResponse {
  readonly status: number;
  readonly headers: Headers;
  readonly json: Record<string, unknown> | null;
  readonly buffer: Buffer;
}

export function extractCookiePair(setCookieHeader: string | null, cookieName = 'screnner_sid'): string {
  if (!setCookieHeader) return '';
  const match = new RegExp(`${cookieName}=([^;\\s]+)`).exec(setCookieHeader);
  return match ? `${cookieName}=${match[1]}` : '';
}

export async function apiRequest(
  target: string | ApiSession,
  method: string,
  reqPath: string,
  body?: unknown,
  options?: {
    headers?: Record<string, string>;
    omitCsrf?: boolean;
    overrideHost?: string;
    overrideOrigin?: string | null;
    overrideCookie?: string;
  },
): Promise<ApiResponse> {
  const baseUrl = typeof target === 'string' ? target : target.baseUrl;
  const parsedBase = new URL(baseUrl);
  const fullUrl = reqPath.startsWith('http') ? reqPath : `${baseUrl}${reqPath}`;

  const headers: Record<string, string> = {
    Host: options?.overrideHost ?? parsedBase.host,
  };

  if (options?.overrideOrigin !== null) {
    const upper = method.toUpperCase();
    if (upper !== 'GET' && upper !== 'HEAD' && upper !== 'OPTIONS') {
      headers.Origin = options?.overrideOrigin ?? baseUrl;
    }
  }

  if (typeof target !== 'string') {
    const cookie = options?.overrideCookie ?? target.cookie;
    if (cookie) headers.Cookie = cookie;
    if (!options?.omitCsrf && target.csrfToken) {
      const upper = method.toUpperCase();
      if (upper !== 'GET' && upper !== 'HEAD' && upper !== 'OPTIONS') {
        headers['X-CSRF-Token'] = target.csrfToken;
      }
    }
  } else if (options?.overrideCookie) {
    headers.Cookie = options.overrideCookie;
  }

  if (options?.headers) {
    for (const [k, v] of Object.entries(options.headers)) {
      headers[k] = v;
    }
  }

  let bodyStr: string | undefined;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    bodyStr = JSON.stringify(body);
  }

  const res = await fetch(fullUrl, {
    method,
    headers,
    body: bodyStr,
    redirect: 'manual',
  });

  const arrayBuf = await res.arrayBuffer();
  const buffer = Buffer.from(arrayBuf);
  const contentType = res.headers.get('content-type') ?? '';
  let json: Record<string, unknown> | null = null;
  if (contentType.includes('application/json')) {
    try {
      const parsed: unknown = JSON.parse(buffer.toString('utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        json = parsed as Record<string, unknown>;
      }
    } catch {
      json = null;
    }
  }

  return { status: res.status, headers: res.headers, json, buffer };
}

export function rawHttpRequest(
  baseUrl: string,
  method: string,
  reqPath: string,
  headers: Record<string, string>,
): Promise<{ status: number; body: string }> {
  const parsed = new URL(baseUrl);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: parsed.hostname,
        port: Number(parsed.port),
        path: reqPath,
        method,
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', reject);
    req.end();
  });
}

export async function apiUnlock(baseUrl: string, token: string): Promise<{ response: ApiResponse; session: ApiSession | null }> {
  const response = await apiRequest(baseUrl, 'POST', '/api/auth/unlock', { token });
  if (response.status !== 200 || !response.json) {
    return { response, session: null };
  }
  const setCookie = response.headers.get('set-cookie');
  const cookie = extractCookiePair(setCookie);
  const csrfToken = typeof response.json.csrfToken === 'string' ? response.json.csrfToken : '';
  const port = Number(new URL(baseUrl).port);
  return {
    response,
    session: cookie && csrfToken ? { baseUrl, port, cookie, csrfToken } : null,
  };
}

export function extractErrorMessage(json: Record<string, unknown> | null): string {
  if (!json) return '';
  if (typeof json.error === 'string') return json.error;
  if (json.error && typeof json.error === 'object' && !Array.isArray(json.error)) {
    const errObj = json.error as Record<string, unknown>;
    if (typeof errObj.message === 'string') return errObj.message;
  }
  return '';
}

export function extractErrorCode(json: Record<string, unknown> | null): string {
  if (!json) return '';
  if (typeof json.code === 'string') return json.code;
  if (json.error && typeof json.error === 'object' && !Array.isArray(json.error)) {
    const errObj = json.error as Record<string, unknown>;
    if (typeof errObj.code === 'string') return errObj.code;
  }
  return '';
}

export interface BrowserSessionHandle {
  readonly context: BrowserContext;
  readonly page: Page;
  readonly pageErrors: string[];
  readonly consoleErrors: string[];
  dispose(): Promise<void>;
}

export async function openPageContext(
  browser: Browser,
  baseUrl: string,
  options?: {
    viewport?: E2EViewport;
    reducedMotion?: 'reduce' | 'no-preference';
    navigateTo?: string;
  },
): Promise<BrowserSessionHandle> {
  const context = await browser.newContext({
    viewport: options?.viewport ?? E2E_CONFIG.viewports.desktop,
    reducedMotion: options?.reducedMotion ?? 'reduce',
    acceptDownloads: true,
  });

  const page = await context.newPage();
  page.setDefaultTimeout(E2E_CONFIG.timeouts.actionMs);
  page.setDefaultNavigationTimeout(E2E_CONFIG.timeouts.navigationMs);

  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];

  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });

  const target = options?.navigateTo ?? baseUrl;
  await page.goto(target, { waitUntil: 'domcontentloaded' });

  return {
    context,
    page,
    pageErrors,
    consoleErrors,
    async dispose(): Promise<void> {
      await context.close();
    },
  };
}

export async function unlockViaUI(page: Page, token: string): Promise<void> {
  const input = page.locator('#session-token-input').or(page.getByLabel(/Session Token/i)).first();
  await input.waitFor({ state: 'visible' });
  await input.fill(token);
  const submitBtn = page.getByRole('button', { name: /Unlock/i }).first();
  await submitBtn.click();
  await page.locator('nav[aria-label="Workspace modes"], [role="tablist"]').first().waitFor({ state: 'visible' });
}

export type WorkspaceTabName = 'Studio' | 'Region' | 'Full Site' | 'Gallery' | 'Security';

export async function selectTab(page: Page, tabName: WorkspaceTabName): Promise<void> {
  const pattern = new RegExp(`^${tabName}(\\s*\\(\\d+\\))?$`, 'i');
  const tabRole = page.getByRole('tab', { name: pattern });
  if ((await tabRole.count()) > 0) {
    await tabRole.first().click();
    return;
  }
  const navBtn = page.locator('nav[aria-label="Workspace modes"] button').filter({ hasText: new RegExp(tabName, 'i') });
  if ((await navBtn.count()) > 0) {
    await navBtn.first().click();
    return;
  }
  // Fallback for compact mobile viewports where text span may be visually hidden on baseline
  const indexMap: Record<WorkspaceTabName, number> = {
    Studio: 0,
    Region: 1,
    'Full Site': 2,
    Gallery: 3,
    Security: 4,
  };
  await page.locator('nav[aria-label="Workspace modes"] button').nth(indexMap[tabName]).click();
}

export function getUrlInput(page: Page): Locator {
  return page.getByRole('textbox', { name: /URL/i }).or(page.locator('header input[type="url"], header input[type="text"]')).first();
}

export async function fillTargetUrl(page: Page, url: string): Promise<void> {
  const input = getUrlInput(page);
  await input.waitFor({ state: 'visible' });
  await input.fill(url);
}

export async function ensureLocalhostToggle(page: Page, desiredOn: boolean): Promise<void> {
  const btn = page.getByRole('button', { name: /LOCALHOST (ON|OFF)/i }).first();
  await btn.waitFor({ state: 'visible' });
  const text = (await btn.innerText()).toUpperCase();
  const isOn = text.includes('LOCALHOST ON');
  if (isOn !== desiredOn) {
    await btn.click();
    const expectedText = desiredOn ? /LOCALHOST ON/i : /LOCALHOST OFF/i;
    await page.getByRole('button', { name: expectedText }).first().waitFor({ state: 'visible' });
  }
}

async function isMediaCardSelected(card: Locator): Promise<boolean> {
  const pressedSelf = await card.getAttribute('aria-pressed');
  if (pressedSelf !== null) {
    return pressedSelf === 'true';
  }
  const checkbox = card.locator('input[type="checkbox"]').first();
  if ((await checkbox.count()) > 0) {
    return checkbox.isChecked();
  }
  const nestedPressed = card.locator('[aria-pressed]').first();
  if ((await nestedPressed.count()) > 0) {
    return (await nestedPressed.getAttribute('aria-pressed')) === 'true';
  }
  return false;
}

async function toggleMediaCardSelection(card: Locator): Promise<void> {
  const checkbox = card.locator('input[type="checkbox"]').first();
  if ((await checkbox.count()) > 0) {
    await checkbox.click();
    return;
  }
  const nestedPressed = card.locator('[aria-pressed]').first();
  if ((await nestedPressed.count()) > 0) {
    await nestedPressed.click();
    return;
  }
  await card.click();
}

export async function selectOnlyDevices(page: Page, targetNames: readonly string[]): Promise<void> {
  const allMediaTab = page.getByRole('tab', { name: /All Media/i }).first();
  if ((await allMediaTab.count()) > 0) {
    await allMediaTab.click();
  }

  const cards = page.locator('.media-card');
  const count = await cards.count();
  const desiredLower = targetNames.map((n) => n.toLowerCase());

  const matchesTarget = async (card: Locator): Promise<boolean> => {
    const text = (await card.innerText()).toLowerCase();
    const titleAttr = (await card.locator('[title]').first().getAttribute('title').catch(() => null)) ?? '';
    return desiredLower.some((d) => text.includes(d) || titleAttr.toLowerCase().includes(d));
  };

  // First select all desired cards so we never drop below 1 selected device
  for (let i = 0; i < count; i += 1) {
    const card = cards.nth(i);
    if (await matchesTarget(card)) {
      if (!(await isMediaCardSelected(card))) {
        await toggleMediaCardSelection(card);
      }
    }
  }

  // Then deselect all non-desired cards
  for (let i = 0; i < count; i += 1) {
    const card = cards.nth(i);
    if (!(await matchesTarget(card))) {
      if (await isMediaCardSelected(card)) {
        await toggleMediaCardSelection(card);
      }
    }
  }
}

export async function focusDeviceCard(page: Page, nameOrShortName: string): Promise<void> {
  const allMediaTab = page.getByRole('tab', { name: /All Media/i }).first();
  if ((await allMediaTab.count()) > 0) {
    await allMediaTab.click();
  }
  const card = page.locator('.media-card').filter({ hasText: nameOrShortName }).first();
  await card.waitFor({ state: 'visible' });
  const focusBtn = card.getByRole('button', { name: /Preview|Focus|Inspect/i }).first();
  if ((await focusBtn.count()) > 0) {
    await focusBtn.click();
    return;
  }
  await card.click();
}

export async function clickStudioCapture(page: Page): Promise<void> {
  const btn = page.locator('header button[type="submit"], header button').filter({ hasText: /^Capture/i }).first();
  await btn.waitFor({ state: 'visible' });
  await btn.click();
}

export async function waitForCaptureComplete(page: Page, timeoutMs = E2E_CONFIG.timeouts.captureMs): Promise<void> {
  const capturingIndicator = page
    .locator('button:has-text("Capturing...")')
    .or(page.getByText('Rendering High-Resolution Capture'))
    .first();
  await capturingIndicator.waitFor({ state: 'detached', timeout: timeoutMs }).catch(() => undefined);
  await page
    .locator('[role="status"], [role="alert"], img[src^="/api/captures/"]')
    .or(page.getByText(/Vector PDF Ready/i))
    .first()
    .waitFor({
      state: 'visible',
      timeout: timeoutMs,
    });
}

export async function confirmIfDialogAppears(page: Page, action: 'confirm' | 'cancel' = 'confirm'): Promise<boolean> {
  const dialog = page.locator('[role="dialog"], [role="alertdialog"]').last();
  try {
    await dialog.waitFor({ state: 'visible', timeout: 500 });
  } catch {
    return false;
  }

  if (action === 'cancel') {
    const cancelBtn = dialog.getByRole('button', { name: /Cancel|Close|Keep|Abort/i }).first();
    await cancelBtn.click();
  } else {
    const confirmBtn = dialog.getByRole('button', { name: /Confirm|Delete|Purge|Yes|Continue|Proceed/i }).first();
    await confirmBtn.click();
  }
  await dialog.waitFor({ state: 'detached', timeout: 5000 }).catch(() => undefined);
  return true;
}

export function parsePngDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 24) return null;
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < sig.length; i += 1) {
    if (buf[i] !== sig[i]) return null;
  }
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

export function isWebpMagic(buf: Buffer): boolean {
  if (buf.length < 12) return false;
  return buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';
}

export function isJpegMagic(buf: Buffer): boolean {
  if (buf.length < 3) return false;
  return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
}

export function isPdfMagic(buf: Buffer): boolean {
  if (buf.length < 5) return false;
  return buf.subarray(0, 5).toString('ascii') === '%PDF-';
}

export interface ParsedZipResult {
  readonly valid: boolean;
  readonly files: string[];
  readonly manifest: Record<string, unknown> | null;
}

export function parseZipArchive(buf: Buffer): ParsedZipResult {
  if (buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b) {
    return { valid: false, files: [], manifest: null };
  }
  try {
    const entries = unzipSync(new Uint8Array(buf));
    const files = Object.keys(entries);
    const manifestBytes = entries['manifest.json'];
    let manifest: Record<string, unknown> | null = null;
    if (manifestBytes) {
      const parsed: unknown = JSON.parse(strFromU8(manifestBytes));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        manifest = parsed as Record<string, unknown>;
      }
    }
    return { valid: true, files, manifest };
  } catch {
    return { valid: false, files: [], manifest: null };
  }
}

export async function assertNoHorizontalOverflow(page: Page, contextLabel: string): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  assert(
    metrics.scrollWidth <= metrics.innerWidth,
    `${contextLabel}: horizontal overflow detected (scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth})`,
  );
}

export function parseRgbColor(cssColor: string): [number, number, number] | null {
  const match = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i.exec(cssColor.trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function relativeLuminance(rgb: [number, number, number]): number {
  const [r, g, b] = rgb.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function computeContrastRatio(fgCss: string, bgCss: string): number | null {
  const fg = parseRgbColor(fgCss);
  const bg = parseRgbColor(bgCss);
  if (!fg || !bg) return null;
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

export interface SharedSuiteContext {
  readonly projectRoot: string;
  readonly server: ScrennerServerHandle;
  readonly fixtures: FixtureServerHandle;
  readonly browser: Browser;
  readonly forbiddenPorts: ReadonlySet<number>;
  readonly sessionPool: ApiSession[];
  nextSessionIndex: number;
}

export async function createSharedSuiteContext(projectRoot: string): Promise<SharedSuiteContext> {
  const server = await startScrennerServer(projectRoot);
  const forbiddenPorts = new Set<number>([E2E_CONFIG.devClientPort, server.port]);
  const fixtures = await startFixtureServer([E2E_CONFIG.devClientPort, server.port]);
  const browser = await chromium.launch({
    headless: E2E_CONFIG.headless,
    args: [...E2E_CONFIG.chromiumArgs],
  });

  const sessionPool: ApiSession[] = [];
  for (let i = 0; i < 6; i += 1) {
    const { session } = await apiUnlock(server.baseUrl, server.unlockToken);
    assert(session !== null, 'Expected initial pool API unlock to succeed');
    sessionPool.push(session);
  }

  return {
    projectRoot,
    server,
    fixtures,
    browser,
    forbiddenPorts,
    sessionPool,
    nextSessionIndex: 0,
  };
}

export async function disposeSharedSuiteContext(ctx: SharedSuiteContext): Promise<void> {
  await ctx.browser.close().catch(() => undefined);
  await ctx.fixtures.close().catch(() => undefined);
  await ctx.server.stop().catch(() => undefined);
}

export async function createUnlockedSession(ctx: SharedSuiteContext): Promise<ApiSession> {
  const idx = ctx.nextSessionIndex % ctx.sessionPool.length;
  ctx.nextSessionIndex += 1;
  const pooled = ctx.sessionPool[idx];
  assert(pooled !== undefined, 'Expected pooled API session');
  return pooled;
}

export async function openUnlockedPage(
  ctx: SharedSuiteContext,
  options?: { viewport?: E2EViewport; reducedMotion?: 'reduce' | 'no-preference'; freshSession?: boolean },
): Promise<BrowserSessionHandle> {
  if (options?.freshSession) {
    const handle = await openPageContext(ctx.browser, ctx.server.baseUrl, options);
    await unlockViaUI(handle.page, ctx.server.unlockToken);
    return handle;
  }

  const pooled = await createUnlockedSession(ctx);
  const sidValue = pooled.cookie.replace(/^screnner_sid=/, '');
  const context = await ctx.browser.newContext({
    viewport: options?.viewport ?? E2E_CONFIG.viewports.desktop,
    reducedMotion: options?.reducedMotion ?? 'reduce',
    acceptDownloads: true,
  });
  await context.addCookies([
    {
      name: 'screnner_sid',
      value: sidValue,
      domain: '127.0.0.1',
      path: '/',
      httpOnly: true,
      sameSite: 'Strict',
    },
  ]);

  const page = await context.newPage();
  page.setDefaultTimeout(E2E_CONFIG.timeouts.actionMs);
  page.setDefaultNavigationTimeout(E2E_CONFIG.timeouts.navigationMs);

  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];

  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });

  await page.goto(ctx.server.baseUrl, { waitUntil: 'domcontentloaded' });
  await page.locator('nav[aria-label="Workspace modes"], [role="tablist"]').first().waitFor({ state: 'visible' });

  return {
    context,
    page,
    pageErrors,
    consoleErrors,
    async dispose(): Promise<void> {
      await context.close();
    },
  };
}

export async function triggerAndAwaitDownload(
  page: Page,
  trigger: () => Promise<void>,
): Promise<Buffer> {
  const [download] = await Promise.all([page.waitForEvent('download'), trigger()]);
  const filePath = await download.path();
  assert(filePath !== null, 'Expected Playwright download file path');
  return fs.readFileSync(filePath);
}

export type E2ETag = 'baseline' | 'M1' | 'M2';
export type E2ETier = 1 | 2 | 3 | 4;

export interface E2ETestCase {
  readonly id: string;
  readonly tier: E2ETier;
  readonly feature: string;
  readonly title: string;
  readonly tags: readonly E2ETag[];
  readonly run: (ctx: SharedSuiteContext) => Promise<void>;
}

export async function apiPollJobUntilDone(
  session: ApiSession,
  jobId: string,
  timeoutMs = E2E_CONFIG.timeouts.captureMs,
): Promise<Record<string, unknown>> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await apiRequest(session, 'GET', `/api/capture/jobs/${encodeURIComponent(jobId)}`);
    assertEqual(res.status, 200, 'Expected GET /api/capture/jobs/:id to return 200');
    const job = res.json;
    assert(job !== null, 'Expected JSON body from job status');
    const status = String(job.status ?? '');
    if (status === 'completed' || status === 'failed' || status === 'cancelled') {
      return job;
    }
    await delay(200);
  }
  throw new Error(`Timed out waiting for async capture job ${jobId}`);
}
