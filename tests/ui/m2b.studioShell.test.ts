import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer as createViteServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CATEGORY_LABELS, DEVICE_PACKS, DEVICE_PRESETS } from '@shared/devices';
import { normalizeUrlInput } from '@client/App';
import {
  DeviceSilhouette,
  resolveEffectiveDimensions,
  resolveEffectiveFoldConfig,
} from '@client/components/DeviceSilhouette';
import { ResponsiveMediaBar } from '@client/components/ResponsiveMediaBar';
import { UnlockScreen } from '@client/components/UnlockScreen';
import { ViewportSchematic } from '@client/components/ViewportSchematic';
import { resolveEffectiveFoldConfig as serverResolveEffectiveFoldConfig } from '../../server/engine/compositor.js';

const ROOT_DIR = path.resolve(__dirname, '../..');

function readSource(relPath: string): string {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

function getPreset(id: string) {
  const found = DEVICE_PRESETS.find((p) => p.id === id);
  if (!found) throw new Error(`Missing preset ${id}`);
  return found;
}

describe('M2b Suite 1: Pure Helpers, Parity & URL Normalization', () => {
  it('resolveEffectiveFoldConfig matches server/engine/compositor.ts across portrait, landscape, and asymmetric hinges', () => {
    const foldPresets = [
      getPreset('iphone-fold-unfolded'),
      getPreset('iphone-fold-cover'),
      getPreset('galaxy-z-fold-6-unfolded'),
      getPreset('galaxy-z-flip-6'),
      getPreset('pixel-9-pro-fold'),
      getPreset('desktop-fhd'),
    ];

    for (const preset of foldPresets) {
      for (const orientation of ['portrait', 'landscape'] as const) {
        const clientResult = resolveEffectiveFoldConfig(
          preset.foldConfig,
          preset.width,
          preset.height,
          orientation,
        );
        const serverResult = serverResolveEffectiveFoldConfig(
          preset.foldConfig,
          preset.width,
          preset.height,
          orientation,
        );
        expect(clientResult).toEqual(serverResult);
      }
    }

    const asymmetricH = { axis: 'horizontal' as const, foldPositionPercent: 35, state: 'unfolded' as const, hingeWidthPx: 10 };
    expect(resolveEffectiveFoldConfig(asymmetricH, 400, 800, 'landscape')).toEqual(
      serverResolveEffectiveFoldConfig(asymmetricH, 400, 800, 'landscape'),
    );
    expect(resolveEffectiveFoldConfig(asymmetricH, 400, 800, 'landscape')).toEqual({
      axis: 'vertical',
      foldPositionPercent: 65,
      state: 'unfolded',
      hingeWidthPx: 10,
    });

    const asymmetricV = { axis: 'vertical' as const, foldPositionPercent: 40, state: 'unfolded' as const, hingeWidthPx: 12 };
    expect(resolveEffectiveFoldConfig(asymmetricV, 780, 844, 'landscape')).toEqual(
      serverResolveEffectiveFoldConfig(asymmetricV, 780, 844, 'landscape'),
    );
  });

  it('resolveEffectiveDimensions rotates width, height, aspectRatio, and foldConfig on landscape', () => {
    const iphoneFold = getPreset('iphone-fold-unfolded');
    expect(resolveEffectiveDimensions(iphoneFold, 'portrait')).toEqual({
      width: 780,
      height: 844,
      aspectRatio: '13:14',
      isRotated90: false,
      foldConfig: {
        axis: 'vertical',
        foldPositionPercent: 50,
        state: 'unfolded',
        hingeWidthPx: 12,
      },
    });
    expect(resolveEffectiveDimensions(iphoneFold, 'landscape')).toEqual({
      width: 844,
      height: 780,
      aspectRatio: '14:13',
      isRotated90: true,
      foldConfig: {
        axis: 'horizontal',
        foldPositionPercent: 50,
        state: 'unfolded',
        hingeWidthPx: 12,
      },
    });

    const flip = getPreset('galaxy-z-flip-6');
    expect(resolveEffectiveDimensions(flip, 'landscape')).toEqual({
      width: 915,
      height: 412,
      aspectRatio: '9:22',
      isRotated90: true,
      foldConfig: {
        axis: 'vertical',
        foldPositionPercent: 50,
        state: 'unfolded',
        hingeWidthPx: 12,
      },
    });
  });

  it('normalizeUrlInput handles schemeless domains, loopback hosts, and rejects unsafe schemes', () => {
    expect(normalizeUrlInput('example.com')).toEqual({
      normalized: 'https://example.com',
      valid: true,
      isLocalhost: false,
    });
    expect(normalizeUrlInput('localhost:3000/dashboard')).toEqual({
      normalized: 'http://localhost:3000/dashboard',
      valid: true,
      isLocalhost: true,
    });
    expect(normalizeUrlInput('127.0.0.1:5173/')).toEqual({
      normalized: 'http://127.0.0.1:5173/',
      valid: true,
      isLocalhost: true,
    });
    expect(normalizeUrlInput('[::1]:8080/test')).toEqual({
      normalized: 'http://[::1]:8080/test',
      valid: true,
      isLocalhost: true,
    });
    expect(normalizeUrlInput('https://docs.example.com/a?x=1')).toEqual({
      normalized: 'https://docs.example.com/a?x=1',
      valid: true,
      isLocalhost: false,
    });
    expect(normalizeUrlInput('')).toMatchObject({ valid: false });
    expect(normalizeUrlInput('javascript:alert(1)')).toMatchObject({ valid: false });
    expect(normalizeUrlInput('file:///etc/passwd')).toMatchObject({ valid: false });
    expect(normalizeUrlInput('ftp://example.com')).toMatchObject({ valid: false });
  });
});

describe('M2b Suite 2: SSR Component Markup, Accessibility & Visual Bans', () => {
  it('UnlockScreen renders unified SCRENNER branding, required selectors, reason notice, and zero legacy drift', () => {
    const html = renderToStaticMarkup(
      React.createElement(UnlockScreen, {
        onUnlocked: () => undefined,
        reason: 'Your previous session expired. Paste your access token to continue.',
      }),
    );

    expect(html).toContain('SCRENNER');
    expect(html).toContain('127.0.0.1 ONLY');
    expect(html).toContain('for="session-token-input"');
    expect(html).toContain('id="session-token-input"');
    expect(html).toContain('Local Session Token');
    expect(html).toContain('Unlock Studio');
    expect(html).toContain('role="status"');
    expect(html).toContain('Your previous session expired.');
    expect(html).not.toContain('start-screnner.bat');
    expect(html).not.toContain('.screnner/session.token');
    expect(html).not.toContain('backdrop-blur');
    expect(html).not.toMatch(/\p{Extended_Pictographic}/u);
  });

  it('ViewportSchematic and DeviceSilhouette render rotated foldable hinges and flipped aspect ratios', () => {
    const iphoneFold = getPreset('iphone-fold-unfolded');
    const flip = getPreset('galaxy-z-flip-6');

    const portraitHtml = renderToStaticMarkup(
      React.createElement(ViewportSchematic, {
        device: iphoneFold,
        orientation: 'portrait',
        dpr: 3,
        showFoldCrease: true,
        selectedCount: 3,
      }),
    );
    expect(portraitHtml).toContain('Active Viewport Blueprint');
    expect(portraitHtml).toContain('3 Screens Queued');
    expect(portraitHtml).toContain('780 × 844 CSS px');
    expect(portraitHtml).toContain('13:14');
    expect(portraitHtml).toContain('data-fold-axis="vertical"');

    const landscapeHtml = renderToStaticMarkup(
      React.createElement(ViewportSchematic, {
        device: iphoneFold,
        orientation: 'landscape',
        dpr: 3,
        showFoldCrease: true,
        selectedCount: 1,
      }),
    );
    expect(landscapeHtml).toContain('1 Screen Queued');
    expect(landscapeHtml).toContain('844 × 780 CSS px');
    expect(landscapeHtml).toContain('14:13');
    expect(landscapeHtml).toContain('data-fold-axis="horizontal"');
    expect(landscapeHtml).toContain('top:50%');

    const flipLandscapeSilhouette = renderToStaticMarkup(
      React.createElement(DeviceSilhouette, {
        preset: flip,
        orientation: 'landscape',
        active: true,
      }),
    );
    expect(flipLandscapeSilhouette).toContain('data-fold-axis="vertical"');
  });

  it('ResponsiveMediaBar separates preview/selection/orientation controls without nested buttons and supports selectionNotice', () => {
    const html = renderToStaticMarkup(
      React.createElement(ResponsiveMediaBar, {
        categories: CATEGORY_LABELS,
        presets: [...DEVICE_PRESETS],
        packs: [...DEVICE_PACKS],
        selectedIds: ['iphone-fold-unfolded'],
        focusedDeviceId: 'iphone-fold-unfolded',
        orientation: 'portrait',
        deviceOrientations: { 'iphone-fold-unfolded': 'landscape' },
        dprOverride: null,
        selectionNotice: 'At least one screen must stay selected for capture.',
        onToggleDevice: () => undefined,
        onFocusDevice: () => undefined,
        onToggleDeviceOrientation: () => undefined,
        onApplyPack: () => undefined,
        onCreateCustomPreset: async () => undefined,
        onDeleteCustomPreset: async () => undefined,
      }),
    );

    expect(html).toContain('All Media');
    expect(html).toContain('Custom Screen');
    expect(html).toContain('844×780');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('role="status"');
    expect(html).toContain('At least one screen must stay selected for capture.');
    expect(html).not.toMatch(/class="media-card[^"]*"[^>]*role="button"/);
  });

  it('M2b client components contain zero emojis, zero backdrop-blur, zero pill badges, and zero multi-color gradients', () => {
    const files = [
      'client/src/App.tsx',
      'client/src/components/UnlockScreen.tsx',
      'client/src/components/ResponsiveMediaBar.tsx',
      'client/src/components/ViewportSchematic.tsx',
      'client/src/components/DeviceSilhouette.tsx',
    ];
    for (const relPath of files) {
      const src = readSource(relPath);
      expect(src, `${relPath} must not use emojis`).not.toMatch(/\p{Extended_Pictographic}/u);
      expect(src, `${relPath} must not use backdrop-blur`).not.toMatch(/backdrop-blur|backdrop-filter/i);
      expect(src, `${relPath} must not use AI pill badges`).not.toMatch(/01\s*\/\//);
      expect(src, `${relPath} must not use gradient classes`).not.toMatch(/bg-gradient-|linear-gradient|radial-gradient/);
    }
  });
});

describe('M2b Suite 3: Real Chromium Studio Shell, Responsive, Accessibility & Async Job E2E', () => {
  let viteServer: ViteDevServer;
  let viteBaseUrl: string;
  let browser: Browser;

  beforeAll(async () => {
    viteServer = await createViteServer({
      configFile: path.resolve(ROOT_DIR, 'vite.config.ts'),
      logLevel: 'silent',
      server: {
        host: '127.0.0.1',
        port: 0,
        strictPort: false,
      },
    });
    await viteServer.listen();
    const addr = viteServer.httpServer?.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('Failed to bind Vite dev server for M2b browser tests');
    }
    viteBaseUrl = `http://127.0.0.1:${addr.port}`;
    browser = await chromium.launch({ headless: true });
  }, 60000);

  afterAll(async () => {
    await browser?.close();
    await viteServer?.close();
  });

  interface MockControl {
    authenticated: boolean;
    nextAuth401: boolean;
    startedJobs: Array<{ url?: string; deviceOrientations?: Record<string, string> }>;
    cancelledJobIds: string[];
    inspectCalls: number;
    inspectUrls: string[];
    crawlCalls: Array<{ url: string; allowLocalhost: boolean }>;
    customCreateDelayMs: number;
    customCreateMode: 'conflict' | 'success';
  }

  async function installApiMocks(page: Page, initialAuth = true): Promise<MockControl> {
    const ctrl: MockControl = {
      authenticated: initialAuth,
      nextAuth401: false,
      startedJobs: [],
      cancelledJobIds: [],
      inspectCalls: 0,
      inspectUrls: [],
      crawlCalls: [],
      customCreateDelayMs: 0,
      customCreateMode: 'conflict',
    };

    let pollCount = 0;
    let jobSeq = 0;

    await page.route('**/api/**', async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const pathname = url.pathname;
      const method = req.method().toUpperCase();

      if (pathname === '/api/auth/status') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(
            ctrl.authenticated
              ? { authenticated: true, csrfToken: 'test-csrf-token' }
              : { authenticated: false },
          ),
        });
        return;
      }

      if (pathname === '/api/auth/unlock' && method === 'POST') {
        const body = req.postDataJSON() as { token?: string };
        if (body.token === 'valid-token-123') {
          ctrl.authenticated = true;
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ authenticated: true, csrfToken: 'test-csrf-token' }),
          });
        } else {
          await route.fulfill({
            status: 401,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'Invalid local session token.', code: 'INVALID_TOKEN' }),
          });
        }
        return;
      }

      if (pathname === '/api/auth/logout' && method === 'POST') {
        ctrl.authenticated = false;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true }),
        });
        return;
      }

      if (!ctrl.authenticated || ctrl.nextAuth401) {
        ctrl.authenticated = false;
        ctrl.nextAuth401 = false;
        await route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify({
            error: 'Session locked. Please authenticate with your local SCRENNER session token.',
            code: 'AUTH_REQUIRED',
          }),
        });
        return;
      }

      if (pathname === '/api/devices' && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            categories: CATEGORY_LABELS,
            presets: DEVICE_PRESETS,
            packs: DEVICE_PACKS,
          }),
        });
        return;
      }

      if (pathname === '/api/devices/custom' && method === 'POST') {
        if (ctrl.customCreateDelayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, ctrl.customCreateDelayMs));
        }
        if (ctrl.customCreateMode === 'success') {
          const body = req.postDataJSON() as {
            name: string;
            category: string;
            width: number;
            height: number;
            dpr: number;
            isMobile: boolean;
            hasTouch: boolean;
            isFoldable: boolean;
            foldAxis: 'vertical' | 'horizontal' | null;
          };
          await route.fulfill({
            status: 201,
            contentType: 'application/json',
            body: JSON.stringify({
              preset: {
                id: 'custom-test-1',
                name: body.name,
                shortName: body.name,
                category: body.category,
                width: body.width,
                height: body.height,
                defaultDpr: body.dpr,
                isMobile: body.isMobile,
                hasTouch: body.hasTouch,
                isFoldable: body.isFoldable,
                foldConfig: body.isFoldable
                  ? {
                      axis: body.foldAxis ?? 'vertical',
                      foldPositionPercent: 50,
                      state: 'unfolded',
                      hingeWidthPx: 12,
                    }
                  : undefined,
                userAgent: 'Mozilla/5.0',
                aspectRatio: `${body.width}:${body.height}`,
                specLabel: `${body.width}×${body.height} · ${body.dpr}x`,
                isCustom: true,
              },
            }),
          });
          return;
        }
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Preset name already exists.', code: 'DUPLICATE_PRESET' }),
        });
        return;
      }

      if (pathname === '/api/captures' && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            captures: [
              {
                id: '550e8400-e29b-41d4-a716-446655440000',
                url: 'https://example.com',
                normalizedUrl: 'https://example.com/',
                pageTitle: 'Example Domain',
                deviceId: 'iphone-fold-unfolded',
                deviceName: 'iPhone Fold (Unfolded)',
                category: 'foldable',
                width: 780,
                height: 844,
                outputWidth: 2340,
                outputHeight: 2532,
                dpr: 3,
                orientation: 'portrait',
                mode: 'viewport',
                format: 'pdf',
                selector: null,
                clipJson: null,
                framed: false,
                foldCreaseApplied: true,
                fileName: 'example.pdf',
                fileSize: 10240,
                sha256: 'a'.repeat(64),
                durationMs: 120,
                createdAt: '2026-12-14T00:00:00.000Z',
              },
            ],
            total: 1,
            limit: 100,
            offset: 0,
          }),
        });
        return;
      }

      if (pathname === '/api/inspect' && method === 'POST') {
        ctrl.inspectCalls += 1;
        const body = req.postDataJSON() as { url?: string } | null;
        if (body?.url) {
          ctrl.inspectUrls.push(body.url);
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            url: body?.url ?? 'https://example.com',
            pageTitle: 'Example Domain',
            viewportWidth: 780,
            viewportHeight: 844,
            documentWidth: 780,
            documentHeight: 844,
            previewDataUrl:
              'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
            elements: [
              {
                selector: '#hero',
                tag: 'section',
                label: 'Hero Section',
                x: 10,
                y: 20,
                width: 300,
                height: 150,
              },
            ],
          }),
        });
        return;
      }

      if (pathname === '/api/crawl' && method === 'POST') {
        const body = req.postDataJSON() as { url?: string; allowLocalhost?: boolean } | null;
        ctrl.crawlCalls.push({
          url: body?.url ?? '',
          allowLocalhost: Boolean(body?.allowLocalhost),
        });
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            pages: [
              {
                url: body?.url ?? 'https://example.com',
                title: 'Root Page',
                depth: 0,
              },
            ],
          }),
        });
        return;
      }

      if (pathname === '/api/security/posture' && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            posture: {
              boundHost: '127.0.0.1',
              port: 4177,
              sessionAuthenticated: true,
              csrfEnforced: true,
              ssrfFirewallActive: true,
              dnsRebindingProtection: true,
              browserSandboxActive: true,
              totalBlockedAttempts: 0,
              totalCaptures: 0,
              storageBytes: 0,
            },
            events: [],
          }),
        });
        return;
      }

      if (pathname === '/api/capture/jobs' && method === 'POST') {
        const body = req.postDataJSON() as { url?: string; deviceOrientations?: Record<string, string> };
        ctrl.startedJobs.push(body);
        jobSeq += 1;
        pollCount = 0;
        await route.fulfill({
          status: 202,
          contentType: 'application/json',
          body: JSON.stringify({ jobId: `job-${jobSeq}`, totalSteps: 3 }),
        });
        return;
      }

      if (pathname.startsWith('/api/capture/jobs/') && method === 'GET') {
        const id = pathname.split('/').pop() ?? 'job-1';
        pollCount += 1;
        const cancelled = ctrl.cancelledJobIds.includes(id);
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id,
            status: cancelled ? 'cancelled' : 'running',
            completedSteps: cancelled ? 1 : Math.min(2, pollCount),
            totalSteps: 3,
            currentDeviceId: 'iphone-fold-unfolded',
            currentDeviceName: 'iPhone Fold (Unfolded)',
            currentUrl: 'https://example.com',
            results: [],
            errors: [],
          }),
        });
        return;
      }

      if (pathname.startsWith('/api/capture/jobs/') && method === 'DELETE') {
        const id = pathname.split('/').pop() ?? 'job-1';
        ctrl.cancelledJobIds.push(id);
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            id,
            status: 'cancelled',
            completedSteps: 1,
            totalSteps: 3,
            results: [],
            errors: [],
          }),
        });
        return;
      }

      await route.fulfill({
        status: 404,
        contentType: 'application/json',
        body: JSON.stringify({ error: `Unmocked endpoint: ${method} ${pathname}` }),
      });
    });

    return ctrl;
  }

  it('unlocks cleanly from UnlockScreen with error feedback and valid token', async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    try {
      await installApiMocks(page, false);
      await page.goto(viteBaseUrl, { waitUntil: 'networkidle' });

      await page.locator('text=127.0.0.1 ONLY').waitFor({ state: 'visible' });
      await page.getByRole('button', { name: /Unlock/i }).click();
      await page.locator('[role="alert"]').waitFor({ state: 'visible' });

      await page.getByLabel(/Local Session Token/i).fill('valid-token-123');
      await page.getByRole('button', { name: /Unlock/i }).click();
      await page.getByRole('tablist', { name: 'Workspace modes' }).waitFor({ state: 'visible' });
      expect(consoleErrors).toEqual([]);
    } finally {
      await context.close();
    }
  });

  it.each([
    ['desktop', 1440, 900],
    ['tablet', 768, 1024],
    ['small tablet', 640, 812],
    ['mobile', 375, 812],
  ])('renders all 5 tabs with accessible names, zero horizontal overflow, and zero console errors/GSAP warnings at %s (%dx%d)', async (_label, width, height) => {
    const context = await browser.newContext({ viewport: { width, height } });
    const page = await context.newPage();
    const consoleErrors: string[] = [];
    const gsapWarnings: string[] = [];
    const pageErrors: string[] = [];

    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
      if (msg.type() === 'warning' && msg.text().includes('GSAP')) gsapWarnings.push(msg.text());
    });

    try {
      await installApiMocks(page, true);
      await page.goto(viteBaseUrl, { waitUntil: 'networkidle' });
      await page.getByRole('tablist', { name: 'Workspace modes' }).waitFor({ state: 'visible' });

      for (const tabName of ['Studio', 'Region', 'Full Site', 'Gallery', 'Security'] as const) {
        const tab = page.getByRole('tab', { name: tabName });
        await tab.waitFor({ state: 'visible' });
        await tab.click();
        expect(await tab.getAttribute('aria-selected')).toBe('true');

        const overflow = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        }));
        expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);

        const bounds = await page.evaluate(() => {
          const vw = window.innerWidth;
          const urlInput = document.getElementById('target-url-input');
          const headerElements = Array.from(document.querySelectorAll('header *:not(.sr-only)'));
          const clipped = headerElements
            .map((el) => {
              const style = window.getComputedStyle(el);
              const r = el.getBoundingClientRect();
              return {
                tag: el.tagName,
                id: el.id,
                text: (el.textContent ?? '').trim().slice(0, 40),
                display: style.display,
                visibility: style.visibility,
                left: r.left,
                right: r.right,
                width: r.width,
                height: r.height,
              };
            })
            .filter(
              (r) =>
                r.display !== 'none' &&
                r.visibility !== 'hidden' &&
                r.width > 0 &&
                r.height > 0 &&
                (r.left < -0.5 || r.right > vw + 0.5),
            );
          const captureBtn = document.querySelector('header button[type="submit"]');
          const captureRect = captureBtn?.getBoundingClientRect();
          const urlRect = urlInput?.getBoundingClientRect();
          return {
            vw,
            urlLeft: urlRect?.left ?? null,
            urlRight: urlRect?.right ?? null,
            captureLeft: captureRect?.left ?? null,
            captureRight: captureRect?.right ?? null,
            clipped,
          };
        });
        expect(bounds.urlLeft).not.toBeNull();
        expect(bounds.urlLeft!).toBeGreaterThanOrEqual(0);
        expect(bounds.urlRight!).toBeLessThanOrEqual(bounds.vw + 0.5);
        expect(bounds.captureLeft).not.toBeNull();
        expect(bounds.captureLeft!).toBeGreaterThanOrEqual(-0.5);
        expect(bounds.captureRight!).toBeLessThanOrEqual(bounds.vw + 0.5);
        expect(bounds.clipped).toEqual([]);
      }

      // Check zero nested interactive controls and zero unlabeled inputs/selects in Studio
      await page.getByRole('tab', { name: 'Studio' }).click();
      const studioAudit = await page.evaluate(() => {
        const nested = Array.from(document.querySelectorAll('button, [role="button"]')).filter((el) =>
          Boolean(el.querySelector('button, a[href], input, select')),
        );
        const studioScope = document.querySelectorAll('header input, header select, #tabpanel-studio input, #tabpanel-studio select, section[aria-label="Responsive Media & Device Matrix Bar"] input, section[aria-label="Responsive Media & Device Matrix Bar"] select');
        const unlabeled = Array.from(studioScope).filter((el) => {
          const input = el as HTMLInputElement | HTMLSelectElement;
          const id = input.id;
          const hasFor = Boolean(id && document.querySelector(`label[for="${CSS.escape(id)}"]`));
          const wrapped = Boolean(input.closest('label'));
          const hasAria = Boolean(input.getAttribute('aria-label') || input.getAttribute('aria-labelledby'));
          return !(hasFor || wrapped || hasAria);
        });
        return { nestedCount: nested.length, unlabeledCount: unlabeled.length };
      });
      expect(studioAudit).toEqual({ nestedCount: 0, unlabeledCount: 0 });

      expect(pageErrors).toEqual([]);
      expect(consoleErrors).toEqual([]);
      expect(gsapWarnings).toEqual([]);
    } finally {
      await context.close();
    }
  });

  it('supports separated preview/selection, last-device feedback, per-device orientation, accessible modal, preserved Region state, async cancel, and 401 lock recovery', async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();

    try {
      const ctrl = await installApiMocks(page, true);
      await page.goto(viteBaseUrl, { waitUntil: 'networkidle' });
      await page.getByRole('tablist', { name: 'Workspace modes' }).waitFor({ state: 'visible' });

      // 1. Keyboard tab navigation on workspace tablist
      const studioTab = page.getByRole('tab', { name: 'Studio' });
      await studioTab.focus();
      await page.keyboard.press('ArrowRight');
      expect(await page.getByRole('tab', { name: 'Region' }).getAttribute('aria-selected')).toBe('true');
      await page.keyboard.press('Home');
      expect(await studioTab.getAttribute('aria-selected')).toBe('true');

      // 2. Preview focus does NOT alter selected count; per-device orientation rotates hinge & aspect
      const flipCard = page.locator('.media-card', { hasText: 'Z Flip 6' }).first();
      await flipCard.getByRole('button', { name: /Preview Z Flip 6/i }).click();
      await page.locator('text=412 × 915 CSS px').waitFor({ state: 'visible' });
      await page.locator('button:has-text("Capture (3)")').waitFor({ state: 'visible' });

      await flipCard.getByRole('button', { name: /Switch Z Flip 6 orientation/i }).click();
      await page.locator('text=915 × 412 CSS px').waitFor({ state: 'visible' });
      expect(await page.locator('[data-fold-axis="vertical"]').count()).toBeGreaterThan(0);

      // 3. Deselecting down to 1 device and attempting to deselect the last device shows role="status" feedback
      for (const name of ['iPhone 16 PM', 'Desktop 1080p']) {
        const card = page.locator('.media-card', { hasText: name }).first();
        await card.locator('button[aria-pressed="true"]').click();
      }
      const lastCard = page.locator('.media-card', { hasText: 'iPhone Fold Open' }).first();
      await lastCard.locator('button[aria-pressed="true"]').click();
      const selectionStatus = page.locator('[role="status"]', { hasText: 'At least one screen must stay selected' });
      await selectionStatus.waitFor({ state: 'visible' });
      expect(await lastCard.locator('button[aria-pressed="true"]').count()).toBe(1);
      await selectionStatus.getByRole('button', { name: 'Dismiss' }).click();
      await selectionStatus.waitFor({ state: 'detached' });
      expect(await selectionStatus.count()).toBe(0);

      // 4. Custom Screen modal focus, labels, role=alert error, and Escape dismissal
      const customBtn = page.getByRole('button', { name: 'Custom Screen', exact: true });
      await customBtn.click();
      const modal = page.getByRole('dialog');
      await modal.waitFor({ state: 'visible' });
      expect(await page.evaluate(() => document.activeElement?.id)).toBe('custom-screen-name');
      expect(await modal.locator('label[for="custom-screen-fold-axis"]').count()).toBe(1);
      await modal.getByRole('button', { name: /Save Screen/i }).click();
      await modal.locator('[role="alert"]').waitFor({ state: 'visible' });
      await page.keyboard.press('Escape');
      await modal.waitFor({ state: 'detached' });

      // 5. RegionPicker preserves inspected page across tab switches, resets on URL change
      await page.getByRole('tab', { name: 'Region' }).click();
      await page.getByRole('button', { name: /Load Page into Region Picker/i }).click();
      await page.locator('img[alt^="Inspection preview"]').waitFor({ state: 'visible' });
      await page.getByRole('tab', { name: 'Studio' }).click();
      await page.getByRole('tab', { name: 'Region' }).click();
      await page.locator('img[alt^="Inspection preview"]').waitFor({ state: 'visible' });

      // Change URL to schemeless localhost -> proactive Enable Localhost Mode appears & Region resets
      const urlInput = page.getByRole('textbox', { name: 'Website URL' });
      await urlInput.fill('localhost:3000');
      await page.getByRole('button', { name: 'Enable Localhost Mode' }).waitFor({ state: 'visible' });
      expect(await page.locator('img[alt^="Inspection preview"]').count()).toBe(0);

      // 6. Cross-tab URL normalization + async capture progress + Cancel button
      await urlInput.fill('example.org');
      await page.getByRole('tab', { name: 'Gallery' }).click();
      await page.getByRole('button', { name: /^Capture/i }).click();
      await page.getByRole('progressbar', { name: 'Capture progress' }).waitFor({ state: 'visible' });
      expect(ctrl.startedJobs[0]?.url).toBe('https://example.org');
      expect(ctrl.startedJobs[0]?.deviceOrientations).toEqual({ 'galaxy-z-flip-6': 'landscape' });

      await page.getByRole('button', { name: /Cancel Capture/i }).click();
      await page.locator('[role="status"]', { hasText: /Capture cancelled/i }).waitFor({ state: 'visible' });

      // 7. 401 session expiry transitions back to UnlockScreen with lock reason
      ctrl.nextAuth401 = true;
      await page.getByRole('button', { name: /^Capture/i }).click();
      await page.locator('#session-token-input').waitFor({ state: 'visible' });
      await page.locator('[role="status"]', { hasText: /Session locked/i }).waitFor({ state: 'visible' });
    } finally {
      await context.close();
    }
  });

  it('traps Tab/Shift+Tab focus and locks close paths while saving Custom Screen, and restores focus on 201 save', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();

    try {
      const ctrl = await installApiMocks(page, true);
      await page.goto(viteBaseUrl, { waitUntil: 'networkidle' });
      await page.getByRole('tablist', { name: 'Workspace modes' }).waitFor({ state: 'visible' });

      const customBtn = page.getByRole('button', { name: 'Custom Screen', exact: true });
      await customBtn.click();
      const modal = page.getByRole('dialog');
      await modal.waitFor({ state: 'visible' });
      expect(await page.evaluate(() => document.activeElement?.id)).toBe('custom-screen-name');

      // Shift+Tab 6x from #custom-screen-name must stay inside [role="dialog"] and wrap to Save Screen
      const reverseLabels: string[] = [];
      for (let i = 0; i < 6; i += 1) {
        await page.keyboard.press('Shift+Tab');
        const state = await page.evaluate(() => {
          const dialog = document.querySelector('[role="dialog"]');
          const active = document.activeElement as HTMLElement | null;
          return {
            contained: Boolean(dialog && active && dialog.contains(active)),
            label: active?.getAttribute('aria-label') || active?.textContent?.trim() || active?.id || '',
          };
        });
        expect(state.contained).toBe(true);
        reverseLabels.push(state.label);
      }
      expect(reverseLabels[0]).toBe('Close custom screen dialog');
      expect(reverseLabels[1]).toBe('Save Screen');

      // Tab 15x must stay inside [role="dialog"] and wrap back to Close custom screen dialog
      const forwardLabels: string[] = [];
      for (let i = 0; i < 15; i += 1) {
        await page.keyboard.press('Tab');
        const state = await page.evaluate(() => {
          const dialog = document.querySelector('[role="dialog"]');
          const active = document.activeElement as HTMLElement | null;
          return {
            contained: Boolean(dialog && active && dialog.contains(active)),
            label: active?.getAttribute('aria-label') || active?.textContent?.trim() || active?.id || '',
          };
        });
        expect(state.contained).toBe(true);
        forwardLabels.push(state.label);
      }
      expect(forwardLabels).toContain('Close custom screen dialog');
      expect(forwardLabels).toContain('Save Screen');

      // Mid-save lock & focus recovery when POST /api/devices/custom is pending
      ctrl.customCreateDelayMs = 400;
      ctrl.customCreateMode = 'conflict';
      await modal.locator('#custom-screen-name').fill('Test Fold');
      await modal.getByRole('button', { name: 'Save Screen' }).click();

      const closeX = modal.getByRole('button', { name: 'Close custom screen dialog' });
      const cancelBtn = modal.getByRole('button', { name: 'Cancel' });
      const savingBtn = modal.getByRole('button', { name: /Saving/i });
      await savingBtn.waitFor({ state: 'visible' });

      expect(await closeX.isDisabled()).toBe(true);
      expect(await cancelBtn.isDisabled()).toBe(true);
      expect(await savingBtn.isDisabled()).toBe(true);

      await page.keyboard.press('Escape');
      expect(await modal.isVisible()).toBe(true);
      await modal.click({ position: { x: 4, y: 4 } });
      expect(await modal.isVisible()).toBe(true);

      for (let i = 0; i < 5; i += 1) {
        await page.keyboard.press('Tab');
        expect(
          await page.evaluate(() => Boolean(document.querySelector('[role="dialog"]')?.contains(document.activeElement))),
        ).toBe(true);
      }
      for (let i = 0; i < 5; i += 1) {
        await page.keyboard.press('Shift+Tab');
        expect(
          await page.evaluate(() => Boolean(document.querySelector('[role="dialog"]')?.contains(document.activeElement))),
        ).toBe(true);
      }

      // Wait for 409 error and verify close button re-enables
      await modal.locator('[role="alert"]').waitFor({ state: 'visible' });
      expect(await closeX.isDisabled()).toBe(false);

      // 201 save must close modal even while saving finishes and restore focus to Custom Screen trigger
      ctrl.customCreateMode = 'success';
      ctrl.customCreateDelayMs = 150;
      await modal.getByRole('button', { name: 'Save Screen' }).click();
      await modal.waitFor({ state: 'detached' });
      await page.waitForFunction(() => document.activeElement?.textContent?.includes('Custom Screen'));
    } finally {
      await context.close();
    }
  });

  it('passes normalized URLs to RegionPicker and SiteCrawlerPanel and wraps long error banners at 375px', async () => {
    const context = await browser.newContext({ viewport: { width: 375, height: 812 } });
    const page = await context.newPage();

    try {
      const ctrl = await installApiMocks(page, true);
      await page.goto(viteBaseUrl, { waitUntil: 'networkidle' });
      await page.getByRole('tablist', { name: 'Workspace modes' }).waitFor({ state: 'visible' });

      const urlInput = page.getByRole('textbox', { name: 'Website URL' });

      // 1. Schemeless localhost with query string -> http://localhost:3000?tab=1 in POST /api/inspect
      await urlInput.fill('localhost:3000?tab=1');
      await page.getByRole('button', { name: 'Enable Localhost Mode' }).click();
      await page.getByRole('tab', { name: 'Region' }).click();
      await page.getByRole('button', { name: /Load Page into Region Picker/i }).click();
      await page.locator('img[alt^="Inspection preview"]').waitFor({ state: 'visible' });
      expect(ctrl.inspectUrls.at(-1)).toBe('http://localhost:3000?tab=1');

      // 2. Schemeless host:port -> https://example.com:8443 in POST /api/crawl
      await urlInput.fill('example.com:8443');
      await page.getByRole('tab', { name: 'Full Site' }).click();
      await page.getByRole('button', { name: /Discover Site Routes/i }).click();
      await page.locator('text=Root Page').waitFor({ state: 'visible' });
      expect(ctrl.crawlCalls.at(-1)).toEqual({
        url: 'https://example.com:8443',
        allowLocalhost: true,
      });

      // 3. Long unbroken error message banner wraps cleanly within 375px viewport
      await urlInput.fill('ftp://very-long-unbroken-domain-segment-1234567890-alpha-beta-gamma.example.com/resource');
      await page.getByRole('button', { name: /^Capture/i }).click();
      const alertBanner = page.locator('[role="alert"]').first();
      await alertBanner.waitFor({ state: 'visible' });
      const bannerRect = await alertBanner.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { right: r.right, vw: window.innerWidth, scrollWidth: document.documentElement.scrollWidth };
      });
      expect(bannerRect.right).toBeLessThanOrEqual(bannerRect.vw + 0.5);
      expect(bannerRect.scrollWidth).toBeLessThanOrEqual(bannerRect.vw);
    } finally {
      await context.close();
    }
  });
});
