import { execFile as execFileCb } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { chromium, type Browser, type BrowserContext, type Page, type Response } from 'playwright';
import { DEVICE_PRESETS, type DevicePreset } from '../../shared/devices.js';
import type {
  CaptureJobError,
  CaptureJobRequest,
  CaptureRecord,
  CaptureRequest,
  CrawlRequest,
  InspectRequest,
  InspectResult,
} from '../../shared/schemas.js';
import { getAllowedAppPorts, type AppConfig } from '../config.js';
import type { ScrennerDatabase } from '../db/database.js';
import {
  executePinnedHttpRequest,
  SsrfBlockedError,
  type PinnedHttpResponse,
} from '../security/ssrfTransport.js';
import { isTrackerUrl, validateTargetUrl, type UrlValidationResult } from '../security/urlGuard.js';
import {
  resolveEffectiveFoldConfig,
  resolveEffectiveOrientation,
  SandboxCompositor,
} from './compositor.js';
import {
  canonicalizeCrawlUrl,
  computeSelectorClipRect,
  evaluatePageInspection,
  resolvePdfPagePlan,
  type DocumentMetrics,
} from './regionAndCrawl.js';

const execFileAsync = promisify(execFileCb);

export class CaptureCancelledError extends Error {
  constructor(message = 'Capture job was cancelled.') {
    super(message);
    this.name = 'CaptureCancelledError';
  }
}

export interface CrawledPageInfo {
  url: string;
  title: string;
  depth: number;
}

export interface CaptureJobResult {
  captures: CaptureRecord[];
  errors: Array<{ deviceId: string; error: string }>;
}

export interface CaptureExecutionHooks {
  signal: AbortSignal;
  onSlotAcquired?: () => void;
  onStepStart?: (info: { url: string; deviceId: string; deviceName: string }) => void;
  onStepComplete?: (record: CaptureRecord) => void;
  onStepError?: (error: CaptureJobError) => void;
  onUrlBlocked?: (info: { url: string; code: string; message: string; stepCount: number }) => void;
}

export interface BrowserDiscoveryDeps {
  platform: NodeJS.Platform;
  env: Record<string, string | undefined>;
  homedir: () => string;
  fileExists: (candidatePath: string) => boolean;
  readDir: (dirPath: string) => string[];
  playwrightExecutablePath: () => string;
  regQueryDefaultValue: (regKey: string) => Promise<string | undefined>;
}

interface NavigationTracker {
  active: boolean;
  redirectUrl: string | null;
  cachedResponse: Map<string, PinnedHttpResponse>;
  ssrfError: SsrfBlockedError | null;
}

function defaultIsExistingFile(candidatePath: string): boolean {
  try {
    return fsSync.statSync(candidatePath).isFile();
  } catch {
    return false;
  }
}

function defaultReadDir(dirPath: string): string[] {
  try {
    return fsSync.readdirSync(dirPath);
  } catch {
    return [];
  }
}

async function defaultRegQueryDefaultValue(regKey: string): Promise<string | undefined> {
  try {
    const { stdout } = await execFileAsync('reg.exe', ['query', regKey, '/ve'], {
      timeout: 2500,
      windowsHide: true,
    });
    const match = stdout.match(/\(Default\)\s+REG_(?:EXPAND_)?SZ\s+(.+)/i);
    if (!match?.[1]) return undefined;
    const rawValue = match[1].trim().replace(/^"(.*)"$/, '$1');
    return rawValue || undefined;
  } catch {
    return undefined;
  }
}

function findPlaywrightBinaryInRoot(
  cacheRoot: string,
  platform: NodeJS.Platform,
  deps: Pick<BrowserDiscoveryDeps, 'fileExists' | 'readDir'>,
): string | undefined {
  const entries = deps.readDir(cacheRoot);
  if (entries.length === 0) return undefined;

  const headlessShellDirs = entries
    .filter((d) => /^chromium_headless_shell-\d+$/.test(d))
    .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));

  for (const dir of headlessShellDirs) {
    const candidates =
      platform === 'win32'
        ? [
            path.join(cacheRoot, dir, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe'),
            path.join(cacheRoot, dir, 'chrome-headless-shell-win32', 'chrome-headless-shell.exe'),
          ]
        : platform === 'darwin'
          ? [
              path.join(cacheRoot, dir, 'chrome-headless-shell-mac-arm64', 'chrome-headless-shell'),
              path.join(cacheRoot, dir, 'chrome-headless-shell-mac-x64', 'chrome-headless-shell'),
            ]
          : [path.join(cacheRoot, dir, 'chrome-headless-shell-linux', 'chrome-headless-shell')];

    for (const candidate of candidates) {
      if (deps.fileExists(candidate)) return candidate;
    }
  }

  const chromiumDirs = entries
    .filter((d) => /^chromium-\d+$/.test(d))
    .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));

  for (const dir of chromiumDirs) {
    const candidates =
      platform === 'win32'
        ? [
            path.join(cacheRoot, dir, 'chrome-win64', 'chrome.exe'),
            path.join(cacheRoot, dir, 'chrome-win', 'chrome.exe'),
          ]
        : platform === 'darwin'
          ? [
              path.join(cacheRoot, dir, 'chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
              path.join(cacheRoot, dir, 'chrome-mac-x64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
            ]
          : [path.join(cacheRoot, dir, 'chrome-linux', 'chrome')];

    for (const candidate of candidates) {
      if (deps.fileExists(candidate)) return candidate;
    }
  }

  return undefined;
}

export async function discoverBrowserExecutable(
  explicitPath?: string,
  partialDeps?: Partial<BrowserDiscoveryDeps>,
): Promise<string | undefined> {
  const deps: BrowserDiscoveryDeps = {
    platform: partialDeps?.platform ?? process.platform,
    env: partialDeps?.env ?? process.env,
    homedir: partialDeps?.homedir ?? (() => os.homedir()),
    fileExists: partialDeps?.fileExists ?? defaultIsExistingFile,
    readDir: partialDeps?.readDir ?? defaultReadDir,
    playwrightExecutablePath: partialDeps?.playwrightExecutablePath ?? (() => chromium.executablePath()),
    regQueryDefaultValue: partialDeps?.regQueryDefaultValue ?? defaultRegQueryDefaultValue,
  };

  // Tier 1: Explicit override
  const override = explicitPath?.trim() || deps.env.SCRENNER_BROWSER_PATH?.trim();
  if (override) {
    const resolved = path.resolve(override);
    if (!deps.fileExists(resolved)) {
      throw new Error(
        `Configured browser executable not found at "${resolved}". Check SCRENNER_BROWSER_PATH or browserExecutablePath.`,
      );
    }
    return resolved;
  }

  // Tier 2: Playwright bundled chromium_headless_shell / chromium
  const envBrowsersPath = deps.env.PLAYWRIGHT_BROWSERS_PATH?.trim();
  if (envBrowsersPath && envBrowsersPath !== '0') {
    const foundInEnvRoot = findPlaywrightBinaryInRoot(envBrowsersPath, deps.platform, deps);
    if (foundInEnvRoot) return foundInEnvRoot;
  }

  const defaultPwPath = deps.playwrightExecutablePath();
  if (defaultPwPath && deps.fileExists(defaultPwPath)) {
    return undefined; // Let Playwright launch its managed default binary
  }

  const defaultCacheRoot =
    deps.platform === 'win32'
      ? path.join(deps.env.LOCALAPPDATA?.trim() || path.join(deps.homedir(), 'AppData', 'Local'), 'ms-playwright')
      : deps.platform === 'darwin'
        ? path.join(deps.homedir(), 'Library', 'Caches', 'ms-playwright')
        : path.join(deps.homedir(), '.cache', 'ms-playwright');

  const foundInDefaultCache = findPlaywrightBinaryInRoot(defaultCacheRoot, deps.platform, deps);
  if (foundInDefaultCache) return foundInDefaultCache;

  // Tier 3 & 4: Windows Registry App Paths & EdgeCore
  if (deps.platform === 'win32') {
    const regKeys = [
      'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\msedge.exe',
      'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\App Paths\\msedge.exe',
      'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\msedge.exe',
      'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe',
      'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe',
      'HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe',
    ];

    for (const key of regKeys) {
      const candidate = await deps.regQueryDefaultValue(key);
      if (candidate && deps.fileExists(candidate)) {
        return candidate;
      }
    }

    const programFilesX86 = deps.env['ProgramFiles(x86)']?.trim() || 'C:\\Program Files (x86)';
    const programFiles = deps.env.ProgramFiles?.trim() || 'C:\\Program Files';
    const edgeCoreRoots = [
      path.win32.join(programFilesX86, 'Microsoft', 'EdgeCore'),
      path.win32.join(programFiles, 'Microsoft', 'EdgeCore'),
      path.win32.join(programFilesX86, 'EdgeCore'),
      path.win32.join(programFiles, 'EdgeCore'),
    ];

    for (const edgeCoreDir of edgeCoreRoots) {
      const subdirs = deps
        .readDir(edgeCoreDir)
        .filter((d) => /^\d+(\.\d+)*$/.test(d))
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      for (const ver of subdirs) {
        const candidate = path.win32.join(edgeCoreDir, ver, 'msedge.exe');
        if (deps.fileExists(candidate)) return candidate;
      }
    }

    // Tier 5 (Windows): Standard system install paths
    const localAppData = deps.env.LOCALAPPDATA?.trim() || path.win32.join(deps.homedir(), 'AppData', 'Local');
    const winCandidates = [
      path.win32.join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.win32.join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.win32.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.win32.join(programFilesX86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.win32.join(programFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    ];
    for (const candidate of winCandidates) {
      if (deps.fileExists(candidate)) return candidate;
    }
  } else if (deps.platform === 'darwin') {
    const macCandidates = [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ];
    for (const candidate of macCandidates) {
      if (deps.fileExists(candidate)) return candidate;
    }
  } else {
    const linuxCandidates = [
      '/usr/bin/google-chrome',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
      '/usr/bin/microsoft-edge',
    ];
    for (const candidate of linuxCandidates) {
      if (deps.fileExists(candidate)) return candidate;
    }
  }

  return undefined;
}

async function waitWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return;
  if (signal?.aborted) {
    throw new CaptureCancelledError();
  }
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new CaptureCancelledError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export class CaptureEngine {
  private browser: Browser | null = null;
  private browserLaunchPromise: Promise<Browser> | null = null;
  private activeJobs = 0;
  private readonly waitQueue: Array<() => void> = [];
  private readonly compositor: SandboxCompositor;

  constructor(
    private readonly config: AppConfig,
    private readonly db: ScrennerDatabase,
  ) {
    this.compositor = new SandboxCompositor(() => this.getBrowser(), this.config.maxCapturePixelArea);
  }

  private async acquireSlot(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
      throw new CaptureCancelledError();
    }
    if (this.activeJobs < this.config.maxConcurrentCaptures) {
      this.activeJobs += 1;
      return;
    }
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        const idx = this.waitQueue.indexOf(grant);
        if (idx !== -1) {
          this.waitQueue.splice(idx, 1);
        }
        reject(new CaptureCancelledError());
      };

      const grant = () => {
        if (signal) {
          signal.removeEventListener('abort', onAbort);
        }
        if (signal?.aborted) {
          const next = this.waitQueue.shift();
          if (next) next();
          reject(new CaptureCancelledError());
          return;
        }
        this.activeJobs += 1;
        resolve();
      };

      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }
      this.waitQueue.push(grant);
    });
  }

  private releaseSlot(): void {
    this.activeJobs = Math.max(0, this.activeJobs - 1);
    const next = this.waitQueue.shift();
    if (next) next();
  }

  private async getBrowser(): Promise<Browser> {
    if (this.browser && this.browser.isConnected()) {
      return this.browser;
    }
    if (!this.browserLaunchPromise) {
      this.browserLaunchPromise = (async () => {
        const executablePath = await discoverBrowserExecutable(this.config.browserExecutablePath);
        try {
          const b = await chromium.launch({
            headless: true,
            executablePath,
            args: [
              '--disable-dev-shm-usage',
              '--disable-background-networking',
              '--disable-default-apps',
              '--disable-extensions',
              '--disable-sync',
              '--disable-translate',
              '--metrics-recording-only',
              '--no-first-run',
              '--safebrowsing-disable-auto-update',
              '--disable-webrtc',
              '--dns-prefetch-disable',
              '--force-color-profile=srgb',
            ],
          });
          this.browser = b;
          b.on('disconnected', () => {
            this.browser = null;
            this.browserLaunchPromise = null;
            void this.compositor.dispose().catch(() => undefined);
          });
          return b;
        } catch (err) {
          this.browserLaunchPromise = null;
          const detail = err instanceof Error ? err.message : String(err);
          throw new Error(
            `Unable to launch Chromium/Edge browser (${detail}). Install Microsoft Edge/Chrome, run "npx playwright install chromium", or set SCRENNER_BROWSER_PATH.`,
          );
        }
      })();
    }
    return this.browserLaunchPromise;
  }

  public async shutdown(): Promise<void> {
    await this.compositor.dispose().catch(() => undefined);
    if (this.browser) {
      await this.browser.close().catch(() => undefined);
      this.browser = null;
      this.browserLaunchPromise = null;
    }
  }

  public async close(): Promise<void> {
    await this.shutdown();
  }

  public resolvePresetName(deviceId: string): string {
    const builtIn = DEVICE_PRESETS.find((d) => d.id === deviceId);
    if (builtIn) return builtIn.name;
    const custom = this.db.getCustomPresetById(deviceId);
    return custom ? custom.name : deviceId;
  }

  private resolvePreset(deviceId: string): DevicePreset {
    const builtIn = DEVICE_PRESETS.find((d) => d.id === deviceId);
    if (builtIn) return builtIn;
    const custom = this.db.getCustomPresetById(deviceId);
    if (custom) return custom;
    throw new Error(`Unknown device preset "${deviceId}"`);
  }

  private createNavigationTracker(): NavigationTracker {
    return {
      active: false,
      redirectUrl: null,
      cachedResponse: new Map<string, PinnedHttpResponse>(),
      ssrfError: null,
    };
  }

  private async attachSecurityFirewall(
    context: BrowserContext,
    allowLocalhost: boolean,
    blockTrackers: boolean,
    tracker?: NavigationTracker,
    signal?: AbortSignal,
  ): Promise<void> {
    await context.routeWebSocket(/.*/, async (ws) => {
      this.db.logSecurityEvent(
        'WEBSOCKET_SSRF_BLOCKED',
        'blocked',
        'Blocked outbound WebSocket connection in capture context.',
        ws.url(),
      );
      await ws
        .close({
          code: 1008,
          reason: 'WebSocket connections are blocked by SCRENNER security policy.',
        })
        .catch(() => undefined);
    });

    await context.route('**/*', async (route) => {
      if (signal?.aborted) {
        await route.abort('aborted').catch(() => undefined);
        return;
      }

      const req = route.request();
      const reqUrl = req.url();

      // Allow safe inline data/blob URLs created by the page itself
      if (reqUrl.startsWith('data:') || reqUrl.startsWith('blob:') || reqUrl === 'about:blank') {
        await route.continue().catch(() => undefined);
        return;
      }

      const isMainFrameNavigation = req.isNavigationRequest() && req.frame().parentFrame() === null;
      if (tracker && isMainFrameNavigation && tracker.cachedResponse.has(reqUrl)) {
        const cached = tracker.cachedResponse.get(reqUrl);
        tracker.cachedResponse.delete(reqUrl);
        if (cached) {
          await route
            .fulfill({
              status: cached.status,
              headers: cached.headers,
              body: cached.body,
            })
            .catch(() => undefined);
          return;
        }
      }

      if (blockTrackers && isTrackerUrl(reqUrl)) {
        await route.abort('blockedbyclient').catch(() => undefined);
        return;
      }

      if (!reqUrl.startsWith('http://') && !reqUrl.startsWith('https://')) {
        const protoCheck = await validateTargetUrl(reqUrl, {
          allowLocalhost,
          blockedLoopbackPorts: getAllowedAppPorts(this.config),
        });
        if (!protoCheck.ok) {
          this.db.logSecurityEvent(
            'SUBREQUEST_SSRF_BLOCKED',
            'blocked',
            `${protoCheck.code}: ${protoCheck.reason}`,
            reqUrl,
          );
          if (tracker?.active && isMainFrameNavigation) {
            tracker.ssrfError = new SsrfBlockedError(protoCheck.code, protoCheck.reason, reqUrl);
          }
        }
        await route.abort('accessdenied').catch(() => undefined);
        return;
      }

      try {
        const headers = await req.allHeaders();
        const pinnedRes = await executePinnedHttpRequest({
          url: reqUrl,
          method: req.method(),
          headers,
          body: req.postDataBuffer(),
          allowLocalhost,
          blockedLoopbackPorts: getAllowedAppPorts(this.config),
          timeoutMs: this.config.navigationTimeoutMs,
          signal,
          onAuditEvent: (eventType, severity, detail, targetUrl) => {
            this.db.logSecurityEvent(eventType, severity, detail, targetUrl);
          },
          getCookies: async (targetUrl) => {
            const cookies = await context.cookies(targetUrl);
            if (cookies.length === 0) return undefined;
            return cookies.map((c) => `${c.name}=${c.value}`).join('; ');
          },
          setCookies: async (_targetUrl, cookies) => {
            await context.addCookies(cookies);
          },
        });

        if (
          tracker?.active &&
          isMainFrameNavigation &&
          pinnedRes.method === 'GET' &&
          pinnedRes.finalUrl !== reqUrl
        ) {
          tracker.cachedResponse.set(pinnedRes.finalUrl, pinnedRes);
          tracker.redirectUrl = pinnedRes.finalUrl;
          await route.abort('aborted').catch(() => undefined);
          return;
        }

        await route
          .fulfill({
            status: pinnedRes.status,
            headers: pinnedRes.headers,
            body: pinnedRes.body,
          })
          .catch(() => undefined);
      } catch (err) {
        if (err instanceof SsrfBlockedError) {
          if (tracker?.active && isMainFrameNavigation) {
            tracker.ssrfError = err;
          }
          await route.abort('accessdenied').catch(() => undefined);
          return;
        }
        await route.abort('failed').catch(() => undefined);
      }
    });
  }

  private async runGotoWithTimeoutFallback(
    page: Page,
    tracker: NavigationTracker,
    url: string,
    options: { waitUntil: 'networkidle' | 'domcontentloaded' | 'load'; timeout: number },
  ): Promise<Response | null> {
    try {
      return await page.goto(url, options);
    } catch (err) {
      if (tracker.ssrfError) {
        throw tracker.ssrfError;
      }
      if (options.waitUntil === 'networkidle' && err instanceof Error && err.name === 'TimeoutError') {
        await page.waitForLoadState('load', { timeout: 8000 }).catch(() => undefined);
        if (tracker.ssrfError) {
          throw tracker.ssrfError;
        }
        return null;
      }
      throw err;
    }
  }

  private async safeGoto(
    page: Page,
    tracker: NavigationTracker,
    url: string,
    options: { waitUntil: 'networkidle' | 'domcontentloaded' | 'load'; timeout: number },
  ): Promise<Response | null> {
    tracker.active = true;
    tracker.redirectUrl = null;
    tracker.ssrfError = null;
    tracker.cachedResponse.clear();

    try {
      try {
        return await page.goto(url, options);
      } catch (err) {
        if (tracker.ssrfError) {
          throw tracker.ssrfError;
        }
        if (tracker.redirectUrl) {
          const finalUrl = tracker.redirectUrl;
          tracker.redirectUrl = null;
          return await this.runGotoWithTimeoutFallback(page, tracker, finalUrl, options);
        }
        if (options.waitUntil === 'networkidle' && err instanceof Error && err.name === 'TimeoutError') {
          await page.waitForLoadState('load', { timeout: 8000 }).catch(() => undefined);
          if (tracker.ssrfError) {
            throw tracker.ssrfError;
          }
          return null;
        }
        throw err;
      }
    } finally {
      tracker.active = false;
      tracker.redirectUrl = null;
      tracker.cachedResponse.clear();
    }
  }

  private async autoScrollForLazyAssets(page: Page, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
      throw new CaptureCancelledError();
    }
    await page.evaluate(async () => {
      await new Promise<void>((resolve) => {
        const maxSteps = 25;
        let step = 0;
        const distance = Math.max(window.innerHeight * 0.8, 500);
        const timer = window.setInterval(() => {
          step += 1;
          window.scrollBy(0, distance);
          const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
          if (atBottom || step >= maxSteps) {
            window.clearInterval(timer);
            window.scrollTo(0, 0);
            resolve();
          }
        }, 90);
      });
    });
    await waitWithAbort(250, signal);
  }

  private async readDocumentMetrics(page: Page): Promise<DocumentMetrics> {
    return page.evaluate(() => ({
      scrollX: window.scrollX,
      scrollY: window.scrollY,
      docWidth: Math.max(document.documentElement.scrollWidth, window.innerWidth),
      docHeight: Math.max(document.documentElement.scrollHeight, window.innerHeight),
    }));
  }

  private async captureSingleTarget(params: {
    browser: Browser;
    rawUrl: string;
    validated: UrlValidationResult;
    request: Omit<CaptureRequest, 'url'> & { url: string };
    target: CaptureRequest['targets'][number];
    signal?: AbortSignal;
  }): Promise<CaptureRecord> {
    const { browser, rawUrl, validated, request, target, signal } = params;
    if (signal?.aborted) {
      throw new CaptureCancelledError();
    }

    const started = Date.now();
    const preset = this.resolvePreset(target.deviceId);
    const effectiveOrientation = resolveEffectiveOrientation(request, target);
    const baseWidth = target.width ?? preset.width;
    const baseHeight = target.height ?? preset.height;
    const viewportWidth = effectiveOrientation === 'landscape' ? Math.max(baseWidth, baseHeight) : baseWidth;
    const viewportHeight = effectiveOrientation === 'landscape' ? Math.min(baseWidth, baseHeight) : baseHeight;
    const dpr = target.dpr ?? preset.defaultDpr;

    // Guard against extreme memory/pixel-bomb dimensions
    const projectedPixels = viewportWidth * viewportHeight * dpr * dpr;
    const effectiveDpr =
      projectedPixels > this.config.maxCapturePixelArea
        ? Math.max(1, Math.floor(Math.sqrt(this.config.maxCapturePixelArea / (viewportWidth * viewportHeight)) * 10) / 10)
        : dpr;

    const effectiveFoldConfig = resolveEffectiveFoldConfig(
      preset.foldConfig,
      baseWidth,
      baseHeight,
      effectiveOrientation,
    );

    let context: BrowserContext | null = null;
    const onAbort = () => {
      if (context) {
        void context.close().catch(() => undefined);
      }
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    try {
      context = await browser.newContext({
        viewport: { width: viewportWidth, height: viewportHeight },
        deviceScaleFactor: effectiveDpr,
        isMobile: preset.isMobile,
        hasTouch: preset.hasTouch,
        userAgent: preset.userAgent,
        colorScheme: request.colorScheme,
        reducedMotion: request.reducedMotion ? 'reduce' : 'no-preference',
        acceptDownloads: false,
        bypassCSP: false,
        serviceWorkers: 'block',
        ignoreHTTPSErrors: validated.isLoopback,
      });

      if (signal?.aborted) {
        throw new CaptureCancelledError();
      }

      const tracker = this.createNavigationTracker();
      await this.attachSecurityFirewall(context, request.allowLocalhost, request.blockTrackers, tracker, signal);

      const page = await context.newPage();
      page.setDefaultTimeout(this.config.navigationTimeoutMs);

      await this.safeGoto(page, tracker, validated.normalizedUrl, {
        waitUntil: 'networkidle',
        timeout: this.config.navigationTimeoutMs,
      });

      if (signal?.aborted) {
        throw new CaptureCancelledError();
      }

      if (request.hideScrollbars) {
        await page
          .addStyleTag({
            content: '::-webkit-scrollbar{display:none!important;} html,body{scrollbar-width:none!important;}',
          })
          .catch(() => undefined);
      }

      if (request.mode === 'fullpage') {
        await this.autoScrollForLazyAssets(page, signal);
      }

      if (request.waitMs > 0) {
        await waitWithAbort(request.waitMs, signal);
      }

      if (signal?.aborted) {
        throw new CaptureCancelledError();
      }

      const pageTitle = (await page.title().catch(() => '')) || validated.url.hostname;
      const captureId = crypto.randomUUID();
      const fileName = `${captureId}.${request.format}`;
      const outputPath = path.join(this.config.capturesDir, fileName);

      let finalBuffer: Buffer;
      let outputWidth = Math.round(viewportWidth * effectiveDpr);
      let outputHeight = Math.round(viewportHeight * effectiveDpr);
      let recordDpr = effectiveDpr;
      let recordFramed = request.framed;
      let recordFoldCreaseApplied = Boolean(
        request.showFoldCrease && preset.isFoldable && effectiveFoldConfig?.state === 'unfolded',
      );

      if (request.format === 'pdf') {
        let selectorClip: { x: number; y: number; width: number; height: number } | undefined;
        let docMetrics: { scrollX: number; scrollY: number; docWidth: number; docHeight: number };

        if (request.mode === 'selector') {
          if (!request.selector || !request.selector.trim()) {
            throw new Error('A CSS selector is required for selector capture mode.');
          }
          const locator = page.locator(request.selector).first();
          await locator.waitFor({ state: 'visible', timeout: 8000 });
          await locator.scrollIntoViewIfNeeded();
          const box = await locator.boundingBox();
          if (!box) throw new Error(`Element "${request.selector}" has no visible bounding box.`);
          docMetrics = await this.readDocumentMetrics(page);
          selectorClip = computeSelectorClipRect(box, docMetrics, request.selectorPadding);
        } else {
          docMetrics = await this.readDocumentMetrics(page);
        }

        const pdfPlan = resolvePdfPagePlan({
          mode: request.mode,
          viewportWidth,
          viewportHeight,
          docWidth: docMetrics.docWidth,
          docHeight: docMetrics.docHeight,
          selectorClip,
          clip: request.clip,
        });

        if (pdfPlan.cropRect) {
          await page.evaluate(
            ({ cropRect, isolateSelector, selector, pageHeightPx, paginated }) => {
              if (isolateSelector && selector) {
                let targetEl: Element | null = null;
                try {
                  targetEl = document.querySelector(selector);
                } catch {
                  targetEl = null;
                }
                if (targetEl) {
                  const keep = new Set<Element>();
                  let curr: Element | null = targetEl;
                  while (curr) {
                    keep.add(curr);
                    curr = curr.parentElement;
                  }
                  for (const d of targetEl.querySelectorAll('*')) {
                    keep.add(d);
                  }
                  const scopeRoot = document.body ?? document.documentElement;
                  const allElements = scopeRoot?.querySelectorAll('*') ?? [];
                  for (const el of allElements) {
                    if (!keep.has(el)) {
                      (el as HTMLElement).style.setProperty('visibility', 'hidden', 'important');
                    }
                  }
                }
              }

              const bodyEl = document.body;
              const styleHost = document.head ?? document.documentElement;
              const style = document.createElement('style');

              if (!bodyEl) {
                const rootEl = document.documentElement;
                const preRootRect = rootEl.getBoundingClientRect();
                const preRootDocX = preRootRect.left + window.scrollX;
                const preRootDocY = preRootRect.top + window.scrollY;
                const rootCs = window.getComputedStyle(rootEl);
                const existingRootTransform =
                  rootCs.transform && rootCs.transform !== 'none' ? rootCs.transform : '';

                style.textContent = `
                  @page { size: ${cropRect.width}px ${pageHeightPx}px; margin: 0; }
                  :root {
                    contain: ${paginated ? 'inline-size layout' : 'size layout'} !important;
                    margin: 0 !important;
                    padding: 0 !important;
                    border: 0 !important;
                    transform-origin: 0 0 !important;
                  }
                `;
                styleHost.appendChild(style);

                const postRootRect = rootEl.getBoundingClientRect();
                const tx = preRootDocX - (postRootRect.left + window.scrollX) - cropRect.x;
                const ty = preRootDocY - (postRootRect.top + window.scrollY) - cropRect.y;
                rootEl.style.setProperty(
                  'transform',
                  `translate(${tx}px, ${ty}px)${existingRootTransform ? ` ${existingRootTransform}` : ''}`,
                  'important',
                );
                return;
              }

              const preBodyRect = bodyEl.getBoundingClientRect();
              const preBodyDocX = preBodyRect.left + window.scrollX;
              const preBodyDocY = preBodyRect.top + window.scrollY;
              const bodyCs = window.getComputedStyle(bodyEl);
              const existingBodyTransform =
                bodyCs.transform && bodyCs.transform !== 'none' ? bodyCs.transform : '';
              const bodyLayoutW = existingBodyTransform ? bodyEl.offsetWidth : preBodyRect.width;
              const bodyLayoutH = existingBodyTransform ? bodyEl.offsetHeight : preBodyRect.height;

              style.textContent = `
                @page { size: ${cropRect.width}px ${pageHeightPx}px; margin: 0; }
                html {
                  width: ${cropRect.width}px !important;
                  ${paginated ? '' : `height: ${cropRect.height}px !important;\n                  overflow: hidden !important;`}
                  contain: ${paginated ? 'inline-size layout' : 'size layout'} !important;
                  margin: 0 !important;
                  padding: 0 !important;
                  border: 0 !important;
                }
                body {
                  box-sizing: border-box !important;
                  width: ${bodyLayoutW}px !important;
                  min-width: ${bodyLayoutW}px !important;
                  ${paginated ? '' : `height: ${bodyLayoutH}px !important;`}
                  margin: 0 !important;
                  transform-origin: 0 0 !important;
                }
              `;
              styleHost.appendChild(style);

              const postBodyRect = bodyEl.getBoundingClientRect();
              const tx = preBodyDocX - (postBodyRect.left + window.scrollX) - cropRect.x;
              const ty = preBodyDocY - (postBodyRect.top + window.scrollY) - cropRect.y;
              bodyEl.style.setProperty(
                'transform',
                `translate(${tx}px, ${ty}px)${existingBodyTransform ? ` ${existingBodyTransform}` : ''}`,
                'important',
              );
            },
            {
              cropRect: pdfPlan.cropRect,
              isolateSelector: pdfPlan.isolateSelector,
              selector: request.selector ?? null,
              pageHeightPx: pdfPlan.heightPx,
              paginated: pdfPlan.paginated,
            },
          );
        }

        finalBuffer = await page.pdf({
          width: `${pdfPlan.widthPx}px`,
          height: `${pdfPlan.heightPx}px`,
          margin: { top: '0px', right: '0px', bottom: '0px', left: '0px' },
          ...(pdfPlan.pageRanges ? { pageRanges: pdfPlan.pageRanges } : {}),
          printBackground: true,
          preferCSSPageSize: false,
        });

        if (finalBuffer.byteLength === 0 || finalBuffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
          throw new Error('PDF capture produced an empty or invalid PDF buffer.');
        }

        outputWidth = pdfPlan.outputWidth;
        outputHeight = pdfPlan.outputHeight;
        recordDpr = 1;
        recordFramed = false;
        recordFoldCreaseApplied = false;
      } else {
        let rawPng: Buffer;

        if (request.mode === 'selector') {
          if (!request.selector || !request.selector.trim()) {
            throw new Error('A CSS selector is required for selector capture mode.');
          }
          const locator = page.locator(request.selector).first();
          await locator.waitFor({ state: 'visible', timeout: 8000 });
          await locator.scrollIntoViewIfNeeded();

          if (request.selectorPadding > 0) {
            const box = await locator.boundingBox();
            if (!box) throw new Error(`Element "${request.selector}" has no visible bounding box.`);
            const docMetrics = await this.readDocumentMetrics(page);
            const clip = computeSelectorClipRect(box, docMetrics, request.selectorPadding);
            rawPng = await page.screenshot({
              type: 'png',
              fullPage: true,
              clip,
              animations: request.reducedMotion ? 'disabled' : 'allow',
            });
          } else {
            rawPng = await locator.screenshot({
              type: 'png',
              animations: request.reducedMotion ? 'disabled' : 'allow',
            });
          }
        } else if (request.mode === 'clip') {
          if (!request.clip) {
            throw new Error('Clip coordinates (x, y, width, height) are required for region capture mode.');
          }
          rawPng = await page.screenshot({
            type: 'png',
            fullPage: true,
            clip: {
              x: request.clip.x,
              y: request.clip.y,
              width: request.clip.width,
              height: request.clip.height,
            },
            animations: request.reducedMotion ? 'disabled' : 'allow',
          });
        } else {
          rawPng = await page.screenshot({
            type: 'png',
            fullPage: request.mode === 'fullpage',
            animations: request.reducedMotion ? 'disabled' : 'allow',
          });
        }

        const processed = await this.compositor.render({
          rawPngBuffer: rawPng,
          format: request.format,
          quality: request.quality,
          framed: request.framed,
          showFoldCrease: request.showFoldCrease,
          device: preset,
          effectiveFoldConfig,
          displayUrl: validated.normalizedUrl,
          viewportWidth,
          viewportHeight,
          dpr: effectiveDpr,
          signal,
        });
        finalBuffer = processed.buffer;
        outputWidth = processed.outputWidth;
        outputHeight = processed.outputHeight;
      }

      if (signal?.aborted) {
        throw new CaptureCancelledError();
      }

      await fs.writeFile(outputPath, finalBuffer, { mode: 0o600 });
      const sha256 = crypto.createHash('sha256').update(finalBuffer).digest('hex');

      return this.db.insertCapture({
        id: captureId,
        url: rawUrl,
        normalizedUrl: validated.normalizedUrl,
        pageTitle,
        deviceId: preset.id,
        deviceName: preset.name,
        category: preset.category,
        width: viewportWidth,
        height: viewportHeight,
        outputWidth,
        outputHeight,
        dpr: recordDpr,
        orientation: effectiveOrientation,
        mode: request.mode,
        format: request.format,
        selector: request.mode === 'selector' ? (request.selector ?? null) : null,
        clipJson: request.mode === 'clip' && request.clip ? JSON.stringify(request.clip) : null,
        framed: recordFramed,
        foldCreaseApplied: recordFoldCreaseApplied,
        fileName,
        fileSize: finalBuffer.byteLength,
        sha256,
        durationMs: Date.now() - started,
      });
    } catch (err) {
      if (signal?.aborted || err instanceof CaptureCancelledError) {
        throw new CaptureCancelledError();
      }
      throw err;
    } finally {
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
      if (context) {
        await context.close().catch(() => undefined);
        context = null;
      }
    }
  }

  public async capture(request: CaptureRequest): Promise<CaptureJobResult> {
    const validated = await validateTargetUrl(request.url, {
      allowLocalhost: request.allowLocalhost,
      blockedLoopbackPorts: getAllowedAppPorts(this.config),
    });

    if (!validated.ok) {
      this.db.logSecurityEvent('CAPTURE_URL_BLOCKED', 'blocked', `${validated.code}: ${validated.reason}`, request.url);
      throw new Error(validated.reason);
    }

    await this.acquireSlot();
    try {
      const browser = await this.getBrowser();
      const captures: CaptureRecord[] = [];
      const errors: Array<{ deviceId: string; error: string }> = [];

      for (const target of request.targets) {
        try {
          const record = await this.captureSingleTarget({
            browser,
            rawUrl: request.url,
            validated,
            request,
            target,
          });
          captures.push(record);
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Capture failed unexpectedly.';
          errors.push({ deviceId: target.deviceId, error: message });
        }
      }

      return { captures, errors };
    } finally {
      this.releaseSlot();
    }
  }

  public async executeCaptureJob(
    request: CaptureJobRequest,
    urls: string[],
    hooks: CaptureExecutionHooks,
  ): Promise<void> {
    const { signal } = hooks;
    if (signal.aborted) {
      throw new CaptureCancelledError();
    }

    await this.acquireSlot(signal);
    try {
      hooks.onSlotAcquired?.();
      const browser = await this.getBrowser();

      for (const targetUrl of urls) {
        if (signal.aborted) {
          throw new CaptureCancelledError();
        }

        const validated = await validateTargetUrl(targetUrl, {
          allowLocalhost: request.allowLocalhost,
          blockedLoopbackPorts: getAllowedAppPorts(this.config),
        });

        if (!validated.ok) {
          this.db.logSecurityEvent(
            'CAPTURE_URL_BLOCKED',
            'blocked',
            `${validated.code}: ${validated.reason}`,
            targetUrl,
          );
          hooks.onUrlBlocked?.({
            url: targetUrl,
            code: validated.code,
            message: validated.reason,
            stepCount: request.targets.length,
          });
          continue;
        }

        for (const target of request.targets) {
          if (signal.aborted) {
            throw new CaptureCancelledError();
          }

          hooks.onStepStart?.({
            url: validated.normalizedUrl,
            deviceId: target.deviceId,
            deviceName: this.resolvePresetName(target.deviceId),
          });

          try {
            const record = await this.captureSingleTarget({
              browser,
              rawUrl: targetUrl,
              validated,
              request: { ...request, url: targetUrl },
              target,
              signal,
            });
            if (signal.aborted) {
              throw new CaptureCancelledError();
            }
            hooks.onStepComplete?.(record);
          } catch (err) {
            if (signal.aborted || err instanceof CaptureCancelledError) {
              throw new CaptureCancelledError();
            }
            const code = err instanceof SsrfBlockedError ? err.code : undefined;
            const message = err instanceof Error ? err.message : 'Capture failed unexpectedly.';
            hooks.onStepError?.({
              deviceId: target.deviceId,
              url: validated.normalizedUrl,
              ...(code ? { code } : {}),
              message,
            });
          }
        }
      }
    } finally {
      this.releaseSlot();
    }
  }

  public async inspectPage(request: InspectRequest): Promise<InspectResult> {
    const validated = await validateTargetUrl(request.url, {
      allowLocalhost: request.allowLocalhost,
      blockedLoopbackPorts: getAllowedAppPorts(this.config),
    });

    if (!validated.ok) {
      this.db.logSecurityEvent('INSPECT_URL_BLOCKED', 'blocked', `${validated.code}: ${validated.reason}`, request.url);
      throw new Error(validated.reason);
    }

    await this.acquireSlot();
    let context: BrowserContext | null = null;
    try {
      const preset = this.resolvePreset(request.deviceId);
      const baseWidth = request.width ?? preset.width;
      const baseHeight = request.height ?? preset.height;
      const viewportWidth = request.orientation === 'landscape' ? Math.max(baseWidth, baseHeight) : baseWidth;
      const viewportHeight = request.orientation === 'landscape' ? Math.min(baseWidth, baseHeight) : baseHeight;

      const browser = await this.getBrowser();
      context = await browser.newContext({
        viewport: { width: viewportWidth, height: viewportHeight },
        deviceScaleFactor: 1,
        isMobile: preset.isMobile,
        hasTouch: preset.hasTouch,
        userAgent: preset.userAgent,
        colorScheme: request.colorScheme,
        acceptDownloads: false,
        bypassCSP: false,
        serviceWorkers: 'block',
        ignoreHTTPSErrors: validated.isLoopback,
      });

      const tracker = this.createNavigationTracker();
      await this.attachSecurityFirewall(context, request.allowLocalhost, request.blockTrackers, tracker);

      const page = await context.newPage();
      page.setDefaultTimeout(this.config.navigationTimeoutMs);

      await this.safeGoto(page, tracker, validated.normalizedUrl, {
        waitUntil: 'networkidle',
        timeout: this.config.navigationTimeoutMs,
      });

      await this.autoScrollForLazyAssets(page);
      if (request.waitMs > 0) {
        await page.waitForTimeout(request.waitMs);
      }

      const inspection = await page.evaluate(evaluatePageInspection);

      const previewBuf = await page.screenshot({
        type: 'jpeg',
        quality: 80,
        fullPage: true,
        clip: {
          x: 0,
          y: 0,
          width: viewportWidth,
          height: inspection.docHeight,
        },
      });

      return {
        url: validated.normalizedUrl,
        pageTitle: inspection.title,
        viewportWidth,
        viewportHeight,
        documentWidth: inspection.docWidth,
        documentHeight: inspection.docHeight,
        previewDataUrl: `data:image/jpeg;base64,${previewBuf.toString('base64')}`,
        elements: inspection.boxes,
      };
    } finally {
      if (context) await context.close().catch(() => undefined);
      this.releaseSlot();
    }
  }

  public async crawlSite(request: CrawlRequest): Promise<CrawledPageInfo[]> {
    const validated = await validateTargetUrl(request.url, {
      allowLocalhost: request.allowLocalhost,
      blockedLoopbackPorts: getAllowedAppPorts(this.config),
    });

    if (!validated.ok) {
      this.db.logSecurityEvent('CRAWL_URL_BLOCKED', 'blocked', `${validated.code}: ${validated.reason}`, request.url);
      throw new Error(validated.reason);
    }

    await this.acquireSlot();
    let context: BrowserContext | null = null;
    try {
      const browser = await this.getBrowser();
      context = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        acceptDownloads: false,
        bypassCSP: false,
        serviceWorkers: 'block',
        ignoreHTTPSErrors: validated.isLoopback,
      });

      const tracker = this.createNavigationTracker();
      await this.attachSecurityFirewall(context, request.allowLocalhost, true, tracker);

      const page = await context.newPage();
      page.setDefaultTimeout(15_000);

      const rootOrigin = validated.url.origin;
      const canonicalStart = canonicalizeCrawlUrl(validated.normalizedUrl) ?? validated.normalizedUrl;
      const visited = new Set<string>();
      const enqueued = new Set<string>([canonicalStart]);
      const queue: Array<{ url: string; depth: number }> = [{ url: canonicalStart, depth: 0 }];
      const results: CrawledPageInfo[] = [];

      while (queue.length > 0 && results.length < request.maxPages) {
        const current = queue.shift();
        if (!current) break;
        const canonical = canonicalizeCrawlUrl(current.url);
        if (!canonical || visited.has(canonical)) continue;
        visited.add(canonical);

        const check = await validateTargetUrl(canonical, {
          allowLocalhost: request.allowLocalhost,
          blockedLoopbackPorts: getAllowedAppPorts(this.config),
        });
        if (!check.ok || check.url.origin !== rootOrigin) continue;

        try {
          const response = await this.safeGoto(page, tracker, check.normalizedUrl, {
            waitUntil: 'domcontentloaded',
            timeout: 12_000,
          });
          const contentType = response?.headers()['content-type'] ?? '';
          if (contentType && !contentType.includes('text/html')) continue;

          // Bounded SPA hydration settle so client-rendered routes & titles appear
          await page.waitForLoadState('networkidle', { timeout: 3_500 }).catch(() => undefined);
          await page.waitForTimeout(200);

          const landedRaw = page.url();
          const landedCanonical =
            landedRaw && landedRaw !== 'about:blank' ? canonicalizeCrawlUrl(landedRaw) : null;
          const finalUrl = landedCanonical ?? canonicalizeCrawlUrl(check.normalizedUrl) ?? check.normalizedUrl;

          let finalParsed: URL;
          try {
            finalParsed = new URL(finalUrl);
          } catch {
            continue;
          }
          if (finalParsed.origin !== rootOrigin) continue;

          if (finalUrl !== canonical && visited.has(finalUrl)) {
            continue;
          }
          visited.add(finalUrl);

          const title = (await page.title().catch(() => '')) || finalParsed.pathname;
          results.push({ url: finalUrl, title, depth: current.depth });

          if (current.depth < request.maxDepth && results.length < request.maxPages) {
            const links = await page.evaluate(() =>
              Array.from(document.querySelectorAll('a[href]'))
                .map((a) => (a as HTMLAnchorElement).href)
                .filter((href) => href.startsWith('http://') || href.startsWith('https://'))
                .slice(0, 80),
            );

            for (const link of links) {
              const normalized = canonicalizeCrawlUrl(link);
              if (!normalized) continue;
              try {
                const u = new URL(normalized);
                if (u.origin === rootOrigin && !visited.has(normalized) && !enqueued.has(normalized)) {
                  enqueued.add(normalized);
                  queue.push({ url: normalized, depth: current.depth + 1 });
                }
              } catch {
                // Skip malformed link
              }
            }
          }
        } catch (err) {
          if (current.depth === 0 && err instanceof SsrfBlockedError) {
            throw err;
          }
          // Skip unreachable subpage
        }
      }

      return results;
    } finally {
      if (context) await context.close().catch(() => undefined);
      this.releaseSlot();
    }
  }
}
