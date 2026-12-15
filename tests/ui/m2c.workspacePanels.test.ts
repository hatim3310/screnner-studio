import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { chromium, type Browser, type Page } from 'playwright';
import { createServer as createViteServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CATEGORY_LABELS, DEVICE_PACKS, DEVICE_PRESETS } from '@shared/devices';
import type { CaptureRecord, InspectedElementBox, SecurityEventRecord, SecurityPosture } from '@shared/schemas';
import { GalleryPanel } from '@client/components/GalleryPanel';
import { RegionPicker } from '@client/components/RegionPicker';
import { SecurityCenter } from '@client/components/SecurityCenter';
import { SiteCrawlerPanel } from '@client/components/SiteCrawlerPanel';

const ROOT_DIR = path.resolve(__dirname, '../..');

function readSource(relPath: string): string {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

function makeSampleCapture(index: number, overrides?: Partial<CaptureRecord>): CaptureRecord {
  const num = String(index).padStart(4, '0');
  return {
    id: `550e8400-e29b-41d4-a716-44665544${num}`,
    url: `https://example.com/page-${index}`,
    normalizedUrl: `https://example.com/page-${index}`,
    pageTitle: `Sample Page ${index}`,
    deviceId: index % 2 === 0 ? 'iphone-fold-unfolded' : 'desktop-fhd',
    deviceName: index % 2 === 0 ? 'iPhone Fold (Unfolded)' : 'Desktop Full HD',
    category: index % 2 === 0 ? 'foldable' : 'desktop',
    width: index % 2 === 0 ? 780 : 1920,
    height: index % 2 === 0 ? 844 : 1080,
    outputWidth: index % 2 === 0 ? 2340 : 1920,
    outputHeight: index % 2 === 0 ? 2532 : 1080,
    dpr: index % 2 === 0 ? 3 : 1,
    orientation: 'portrait',
    mode: 'viewport',
    format: 'png',
    selector: null,
    clipJson: null,
    framed: false,
    foldCreaseApplied: index % 2 === 0,
    fileName: `capture-${index}.png`,
    fileSize: 20480 + index * 512,
    sha256: `${index % 10}`.repeat(64),
    durationMs: 140,
    createdAt: `2026-12-14T00:00:${String(index % 60).padStart(2, '0')}.000Z`,
    ...overrides,
  };
}

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

describe('M2c Suite 1: Source Compliance (Visual Bans & Legacy Branding)', () => {
  it('M2c panels and App.tsx contain zero banned visuals and zero legacy drift strings', () => {
    const files = [
      'client/src/components/RegionPicker.tsx',
      'client/src/components/SiteCrawlerPanel.tsx',
      'client/src/components/GalleryPanel.tsx',
      'client/src/components/SecurityCenter.tsx',
      'client/src/App.tsx',
    ];

    for (const relPath of files) {
      const src = readSource(relPath);
      expect(src, `${relPath} must not use emojis`).not.toMatch(/\p{Extended_Pictographic}/u);
      expect(src, `${relPath} must not use backdrop-blur`).not.toMatch(/backdrop-blur|backdrop-filter/i);
      expect(src, `${relPath} must not use AI pill badges`).not.toMatch(/01\s*\/\//);
      expect(src, `${relPath} must not use gradient classes`).not.toMatch(
        /bg-gradient-|linear-gradient|radial-gradient/,
      );
      expect(src, `${relPath} must not mention Batch Screener`).not.toContain('Batch Screener');
      expect(src, `${relPath} must not mention start-screnner.bat`).not.toContain('start-screnner.bat');
      expect(src, `${relPath} must not mention .screnner/session.token`).not.toContain('.screnner/session.token');
    }
  });
});

describe('M2c Suite 2: SSR Markup & Accessibility Contracts', () => {
  const defaultDevice = DEVICE_PRESETS[0]!;

  it('RegionPicker renders semantic controls, aria-pressed tool buttons, and no duplicate localhost button', () => {
    const html = renderToStaticMarkup(
      React.createElement(RegionPicker, {
        url: 'https://example.com',
        allowLocalhost: false,
        focusedDevice: defaultDevice,
        orientation: 'portrait',
        colorScheme: 'light',
        blockTrackers: true,
        capturing: false,
        onCaptureRegion: async () => undefined,
      }),
    );

    expect(html).toContain('Load Page into Region Picker');
    expect(html).toContain('DOM Snap');
    expect(html).toContain('Free Crop');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('Capture Selected Part at High-Res');
    expect(html).not.toContain('Enable Localhost Mode');
  });

  it('SiteCrawlerPanel renders labeled inputs, Multi-Page Site Crawler heading, and batch cancel/progress UI', () => {
    const html = renderToStaticMarkup(
      React.createElement(SiteCrawlerPanel, {
        rootUrl: 'https://example.com',
        allowLocalhost: false,
        selectedDeviceIds: ['iphone-fold-unfolded'],
        onBatchCaptureUrl: async () => [],
        onBatchComplete: () => undefined,
      }),
    );

    expect(html).toContain('Multi-Page Site Crawler &amp; Batch Capture');
    expect(html).not.toContain('Batch Screener');
    expect(html).toContain('for="crawler-max-pages"');
    expect(html).toContain('id="crawler-max-pages"');
    expect(html).toContain('for="crawler-max-depth"');
    expect(html).toContain('id="crawler-max-depth"');
    expect(html).toContain('Discover Site Routes');
    expect(html).toContain('Batch Capture (0 Shots)');
  });

  it('GalleryPanel renders labeled filter controls, empty state, and accessible card controls without nested buttons', () => {
    const emptyHtml = renderToStaticMarkup(
      React.createElement(GalleryPanel, {
        captures: [],
        totalCaptures: 0,
        onRefresh: async () => undefined,
        onDelete: async () => undefined,
      }),
    );

    expect(emptyHtml).toContain('for="gallery-search-input"');
    expect(emptyHtml).toContain('id="gallery-search-input"');
    expect(emptyHtml).toContain('for="gallery-category-select"');
    expect(emptyHtml).toContain('id="gallery-category-select"');
    expect(emptyHtml).toContain('No Captures Stored Yet');

    const populatedHtml = renderToStaticMarkup(
      React.createElement(GalleryPanel, {
        captures: [makeSampleCapture(1)],
        totalCaptures: 1,
        onRefresh: async () => undefined,
        onDelete: async () => undefined,
      }),
    );

    expect(populatedHtml).toContain('aria-label="Open full preview for');
    expect(populatedHtml).toContain('aria-label="Select Desktop Full HD capture"');
    expect(populatedHtml).toContain('aria-label="Delete Desktop Full HD capture"');
    expect(populatedHtml).toContain('Showing 1–1 of 1');
  });

  it('SecurityCenter renders posture actions, empty audit state, and zero .screnner/session.token drift', () => {
    const html = renderToStaticMarkup(
      React.createElement(SecurityCenter, {
        onRotated: () => undefined,
        onPurged: async () => undefined,
        onLogout: async () => undefined,
      }),
    );

    expect(html).toContain('Rotate Session Secret');
    expect(html).toContain('Lock Session Now');
    expect(html).toContain('Purge All Local Captures');
    expect(html).toContain('SQLite Security Audit Trail (0 recent events)');
    expect(html).not.toContain('.screnner/session.token');
  });
});

describe('M2c Suite 3: Real Chromium Workspace Panels, Accessibility, Responsive & Error E2E', () => {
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
      throw new Error('Failed to bind Vite dev server for M2c browser tests');
    }
    viteBaseUrl = `http://127.0.0.1:${addr.port}`;
    browser = await chromium.launch({ headless: true });
  }, 60000);

  afterAll(async () => {
    await browser?.close();
    await viteServer?.close();
  });

  interface InspectOverride {
    viewportWidth: number;
    viewportHeight: number;
    documentWidth: number;
    documentHeight: number;
    previewDataUrl?: string;
    elements: InspectedElementBox[];
  }

  interface MockState {
    authenticated: boolean;
    next401OnRotate: boolean;
    next500OnPurge: boolean;
    next500OnExport: boolean;
    inspectRequireLocalhost: boolean;
    inspectOverride?: InspectOverride;
    captures: CaptureRecord[];
    events: SecurityEventRecord[];
    posture: SecurityPosture;
    startedJobs: Array<{
      url?: string;
      urls?: string[];
      mode?: string;
      selector?: string;
      clip?: { x: number; y: number; width: number; height: number };
    }>;
    cancelledJobIds: string[];
    listCalls: Array<{ limit: number; offset: number; search: string; category: string }>;
    deletedIds: string[];
    purgedCount: number;
    crawlCalls: Array<{ url: string; maxPages: number; maxDepth: number }>;
  }

  async function installWorkspaceMocks(page: Page, seedCaptures: CaptureRecord[] = []): Promise<MockState> {
    const state: MockState = {
      authenticated: true,
      next401OnRotate: false,
      next500OnPurge: false,
      next500OnExport: false,
      inspectRequireLocalhost: false,
      captures: [...seedCaptures],
      events: [],
      posture: {
        boundHost: '127.0.0.1',
        port: 4177,
        sessionAuthenticated: true,
        csrfEnforced: true,
        ssrfFirewallActive: true,
        dnsRebindingProtection: true,
        browserSandboxActive: true,
        totalBlockedAttempts: 0,
        totalCaptures: seedCaptures.length,
        storageBytes: seedCaptures.reduce((acc, c) => acc + c.fileSize, 0),
      },
      startedJobs: [],
      cancelledJobIds: [],
      listCalls: [],
      deletedIds: [],
      purgedCount: 0,
      crawlCalls: [],
    };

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
            state.authenticated
              ? { authenticated: true, csrfToken: 'm2c-csrf-token' }
              : { authenticated: false },
          ),
        });
        return;
      }

      if (pathname === '/api/auth/unlock' && method === 'POST') {
        state.authenticated = true;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ authenticated: true, csrfToken: 'm2c-csrf-token' }),
        });
        return;
      }

      if (!state.authenticated) {
        await route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Session locked.', code: 'AUTH_REQUIRED' }),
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

      if (pathname === '/api/captures' && method === 'GET') {
        const limit = Number(url.searchParams.get('limit') ?? '24');
        const offset = Number(url.searchParams.get('offset') ?? '0');
        const search = (url.searchParams.get('search') ?? '').trim().toLowerCase();
        const category = url.searchParams.get('category') ?? 'all';
        state.listCalls.push({ limit, offset, search, category });

        const filtered = state.captures.filter((c) => {
          if (category !== 'all' && c.category !== category) return false;
          if (!search) return true;
          return (
            c.deviceName.toLowerCase().includes(search) ||
            c.url.toLowerCase().includes(search) ||
            c.normalizedUrl.toLowerCase().includes(search) ||
            c.pageTitle.toLowerCase().includes(search)
          );
        });

        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            captures: filtered.slice(offset, offset + limit),
            total: filtered.length,
            limit,
            offset,
          }),
        });
        return;
      }

      if (pathname.startsWith('/api/captures/') && pathname.endsWith('/file') && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'image/png',
          body: TINY_PNG,
        });
        return;
      }

      if (pathname === '/api/captures/export-zip' && method === 'POST') {
        if (state.next500OnExport) {
          state.next500OnExport = false;
          await route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'ZIP packer temporary disk error.', code: 'ZIP_ERROR' }),
          });
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/zip',
          body: Buffer.from('PK\x05\x06' + '\x00'.repeat(18), 'binary'),
        });
        return;
      }

      if (pathname.startsWith('/api/captures/') && method === 'DELETE') {
        const id = decodeURIComponent(pathname.slice('/api/captures/'.length));
        state.deletedIds.push(id);
        state.captures = state.captures.filter((c) => c.id !== id);
        state.posture.totalCaptures = state.captures.length;
        state.posture.storageBytes = state.captures.reduce((acc, c) => acc + c.fileSize, 0);
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true }),
        });
        return;
      }

      if (pathname === '/api/captures' && method === 'DELETE') {
        if (state.next500OnPurge) {
          state.next500OnPurge = false;
          await route.fulfill({
            status: 500,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'Local storage locked by another process.', code: 'PURGE_FAILED' }),
          });
          return;
        }
        const count = state.captures.length;
        state.purgedCount += 1;
        state.captures = [];
        state.posture.totalCaptures = 0;
        state.posture.storageBytes = 0;
        state.events.unshift({
          id: Date.now(),
          eventType: 'LOCAL_DATA_PURGED',
          severity: 'info',
          targetUrl: null,
          detail: `Purged ${count} captures.`,
          createdAt: '2026-12-14T04:00:00.000Z',
        });
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ ok: true, deletedCount: count }),
        });
        return;
      }

      if (pathname === '/api/inspect' && method === 'POST') {
        const body = req.postDataJSON() as { url?: string; allowLocalhost?: boolean };
        if (state.inspectRequireLocalhost && !body.allowLocalhost) {
          await route.fulfill({
            status: 400,
            contentType: 'application/json',
            body: JSON.stringify({
              error: 'Localhost targets are blocked unless Localhost Mode is enabled.',
              code: 'LOCALHOST_BLOCKED',
            }),
          });
          return;
        }
        const override = state.inspectOverride;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            url: body.url ?? 'https://example.com',
            pageTitle: 'M2c Inspect Page',
            viewportWidth: override?.viewportWidth ?? 780,
            viewportHeight: override?.viewportHeight ?? 844,
            documentWidth: override?.documentWidth ?? 780,
            documentHeight: override?.documentHeight ?? 844,
            previewDataUrl: override?.previewDataUrl ?? `data:image/png;base64,${TINY_PNG.toString('base64')}`,
            elements: override?.elements ?? [
              {
                selector: 'header.top-bar',
                tag: 'header',
                label: 'Top Header',
                x: 0,
                y: 0,
                width: 780,
                height: 64,
              },
              {
                selector: '#hero',
                tag: 'section',
                label: 'Hero Section',
                x: 24,
                y: 80,
                width: 732,
                height: 220,
              },
            ],
          }),
        });
        return;
      }

      if (pathname === '/api/crawl' && method === 'POST') {
        const body = req.postDataJSON() as { url: string; maxPages: number; maxDepth: number };
        state.crawlCalls.push({ url: body.url, maxPages: body.maxPages, maxDepth: body.maxDepth });
        const base = body.url.replace(/\/$/, '');
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            pages: [
              { url: `${base}/`, title: 'Home Page', depth: 0 },
              { url: `${base}/about`, title: 'About Page', depth: 1 },
              { url: `${base}/pricing`, title: 'Pricing Page', depth: 1 },
            ],
          }),
        });
        return;
      }

      if (pathname === '/api/capture/jobs' && method === 'POST') {
        const body = req.postDataJSON() as {
          url?: string;
          urls?: string[];
          mode?: string;
          selector?: string;
          clip?: { x: number; y: number; width: number; height: number };
          targets: Array<{ deviceId: string }>;
        };
        state.startedJobs.push(body);
        jobSeq += 1;
        const stepCount = (body.urls?.length ?? 1) * body.targets.length;
        await route.fulfill({
          status: 202,
          contentType: 'application/json',
          body: JSON.stringify({ jobId: `job-${jobSeq}`, totalSteps: stepCount }),
        });
        return;
      }

      if (pathname.startsWith('/api/capture/jobs/') && method === 'GET') {
        const id = pathname.split('/').pop() ?? 'job-1';
        const lastJob = state.startedJobs.at(-1);
        const isMultiBatch = Boolean(lastJob?.urls && lastJob.urls.length > 1);
        const cancelled = state.cancelledJobIds.includes(id);

        if (isMultiBatch && !cancelled) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              id,
              status: 'running',
              completedSteps: 1,
              totalSteps: (lastJob?.urls?.length ?? 1) * 3,
              currentDeviceId: 'iphone-fold-unfolded',
              currentDeviceName: 'iPhone Fold (Unfolded)',
              currentUrl: lastJob?.urls?.[0] ?? 'https://example.com/',
              results: [],
              errors: [],
            }),
          });
          return;
        }

        const created = cancelled
          ? []
          : [makeSampleCapture(900 + jobSeq, { mode: (lastJob?.mode as CaptureRecord['mode']) ?? 'viewport' })];
        if (created.length > 0) {
          state.captures = [...created, ...state.captures];
          state.posture.totalCaptures = state.captures.length;
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id,
            status: cancelled ? 'cancelled' : 'completed',
            completedSteps: cancelled ? 1 : 1,
            totalSteps: isMultiBatch ? (lastJob?.urls?.length ?? 1) * 3 : 1,
            results: created,
            errors: [],
          }),
        });
        return;
      }

      if (pathname.startsWith('/api/capture/jobs/') && method === 'DELETE') {
        const id = pathname.split('/').pop() ?? 'job-1';
        state.cancelledJobIds.push(id);
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            id,
            status: 'cancelled',
            completedSteps: 1,
            totalSteps: 9,
            results: [],
            errors: [],
          }),
        });
        return;
      }

      if (pathname === '/api/security/posture' && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            posture: state.posture,
            events: state.events,
          }),
        });
        return;
      }

      if (pathname === '/api/auth/rotate' && method === 'POST') {
        if (state.next401OnRotate) {
          state.next401OnRotate = false;
          state.authenticated = false;
          await route.fulfill({
            status: 401,
            contentType: 'application/json',
            body: JSON.stringify({ error: 'Session expired before rotation.', code: 'AUTH_REQUIRED' }),
          });
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            csrfToken: 'rotated-csrf-token',
            newUnlockToken: 'rotated-unlock-token-xyz-789',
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

    return state;
  }

  it.each([
    ['mobile', 375, 812],
    ['tablet', 768, 1024],
    ['desktop', 1440, 900],
  ])('audits Region, Full Site, Gallery (empty & populated), and Security for zero overflow, zero nested controls, zero unlabeled inputs, and zero console/GSAP errors at %s (%dx%d)', async (_label, width, height) => {
    const context = await browser.newContext({ viewport: { width, height } });
    const page = await context.newPage();
    const pageErrors: string[] = [];
    const consoleErrors: string[] = [];
    const gsapWarnings: string[] = [];

    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
      if (msg.type() === 'warning' && msg.text().includes('GSAP')) gsapWarnings.push(msg.text());
    });

    try {
      await installWorkspaceMocks(page, []);
      await page.goto(viteBaseUrl, { waitUntil: 'networkidle' });
      await page.getByRole('tablist', { name: 'Workspace modes' }).waitFor({ state: 'visible' });

      // Inspect RegionPicker with 780px viewport so fixed-width overflow regression would be caught
      await page.getByRole('tab', { name: 'Region' }).click();
      await page.getByRole('button', { name: /Load Page into Region Picker/i }).click();
      await page.locator('img[alt^="Inspection preview"]').waitFor({ state: 'visible' });

      for (const tabName of ['Region', 'Full Site', 'Gallery', 'Security'] as const) {
        await page.getByRole('tab', { name: tabName }).click();
        const audit = await page.evaluate(() => {
          const nested = Array.from(document.querySelectorAll('button, [role="button"]')).filter((el) =>
            Boolean(el.querySelector('button, a[href], input, select')),
          );
          const inputs = Array.from(document.querySelectorAll('input, select')).filter((el) => {
            const panel = el.closest('[role="tabpanel"]');
            if (panel && panel.hasAttribute('hidden')) return false;
            const input = el as HTMLInputElement | HTMLSelectElement;
            const id = input.id;
            const hasFor = Boolean(id && document.querySelector(`label[for="${CSS.escape(id)}"]`));
            const wrapped = Boolean(input.closest('label'));
            const hasAria = Boolean(input.getAttribute('aria-label') || input.getAttribute('aria-labelledby'));
            return !(hasFor || wrapped || hasAria);
          });
          return {
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth,
            nestedCount: nested.length,
            unlabeledCount: inputs.length,
          };
        });
        expect(audit.scrollWidth).toBeLessThanOrEqual(audit.innerWidth);
        expect(audit.nestedCount).toBe(0);
        expect(audit.unlabeledCount).toBe(0);
      }

      expect(pageErrors).toEqual([]);
      expect(consoleErrors).toEqual([]);
      expect(gsapWarnings).toEqual([]);
    } finally {
      await context.close();
    }
  });

  it('RegionPicker supports keyboard DOM Snap buttons, pointer Free Crop drag, top-edge badge clamping, tab preservation, URL reset, and single localhost recovery button', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();

    try {
      const state = await installWorkspaceMocks(page, []);
      await page.goto(viteBaseUrl, { waitUntil: 'networkidle' });
      await page.getByRole('tab', { name: 'Region' }).click();

      // 1. Localhost blocked in RegionPicker must NOT render duplicate Enable Localhost Mode button
      state.inspectRequireLocalhost = true;
      await page.getByRole('textbox', { name: 'Website URL' }).fill('http://localhost:3000');
      await page.getByRole('button', { name: /Load Page into Region Picker/i }).click();
      await page.locator('#tabpanel-region [role="alert"]').waitFor({ state: 'visible' });
      expect(await page.getByRole('button', { name: /Enable Localhost Mode/i }).count()).toBe(1);
      await page.getByRole('button', { name: /Enable Localhost Mode/i }).click();

      // 2. Load inspection and verify DOM Snap overlays are keyboard-focusable <button>s with zero div traps
      await page.getByRole('button', { name: /Load Page into Region Picker/i }).click();
      const previewImg = page.locator('img[alt^="Inspection preview"]');
      await previewImg.waitFor({ state: 'visible' });

      const overlayAudit = await previewImg.evaluate((img) => {
        const stage = img.parentElement!;
        const focusableCount = stage.querySelectorAll('button, [tabindex]:not([tabindex="-1"])').length;
        const nonFocusableOverlayDivs = Array.from(
          stage.querySelectorAll('div[style*="left:"], div[style*="top:"], div[role="button"]'),
        ).filter((div) => !div.matches('button, [tabindex]:not([tabindex="-1"])')).length;
        return { focusableCount, nonFocusableOverlayDivs };
      });
      expect(overlayAudit.focusableCount).toBeGreaterThanOrEqual(2);
      expect(overlayAudit.nonFocusableOverlayDivs).toBe(0);

      // Top-edge overlay (y=0) renders badge with top-1 instead of clipping -top-5
      const topOverlayBtn = page.getByRole('button', { name: /Select Top Header/i });
      await topOverlayBtn.focus();
      const badgeClass = await topOverlayBtn.locator('span').getAttribute('class');
      expect(badgeClass).toContain('top-1');

      // Keyboard select #hero and capture
      const heroOverlayBtn = page.getByRole('button', { name: /Select Hero Section/i });
      await heroOverlayBtn.focus();
      await page.keyboard.press('Enter');
      expect(await heroOverlayBtn.getAttribute('aria-pressed')).toBe('true');
      await page.locator('text=732×220 px at (24, 80)').waitFor({ state: 'visible' });

      // Tab switch preserves RegionPicker state
      await page.getByRole('tab', { name: 'Studio' }).click();
      await page.getByRole('tab', { name: 'Region' }).click();
      await previewImg.waitFor({ state: 'visible' });

      // Free Crop pointer drag
      await page.getByRole('button', { name: /Free Crop/i }).click();
      const box = await previewImg.boundingBox();
      expect(box).not.toBeNull();
      await page.mouse.move(box!.x + 40, box!.y + 40);
      await page.mouse.down();
      await page.mouse.move(box!.x + 200, box!.y + 160);
      await page.mouse.up();
      await page.locator('text=/W: \\d+px/').waitFor({ state: 'visible' });

      await page.getByRole('button', { name: /Capture Selected Part at High-Res/i }).click();
      await page.getByRole('tab', { name: 'Studio' }).waitFor({ state: 'visible' });
      expect(state.startedJobs.at(-1)?.mode).toBe('clip');

      // URL change resets RegionPicker
      await page.getByRole('tab', { name: 'Region' }).click();
      await page.getByRole('textbox', { name: 'Website URL' }).fill('https://example.org');
      expect(await page.locator('img[alt^="Inspection preview"]').count()).toBe(0);
    } finally {
      await context.close();
    }
  });

  it('SiteCrawlerPanel executes a single multi-URL batch job, cancels cleanly via DELETE /api/capture/jobs/:id, preserves state across tabs, and resets on URL change', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    try {
      const state = await installWorkspaceMocks(page, []);
      await page.goto(viteBaseUrl, { waitUntil: 'networkidle' });
      await page.getByRole('tab', { name: 'Full Site' }).click();

      await page.getByLabel('Max Pages (1–15)').fill('5');
      await page.getByLabel('Crawl Depth').selectOption('2');
      await page.getByRole('button', { name: /Discover Site Routes/i }).click();
      await page.locator('text=Discovered Pages (3)').waitFor({ state: 'visible' });

      expect(state.crawlCalls.at(-1)).toEqual({
        url: 'https://example.com',
        maxPages: 5,
        maxDepth: 2,
      });

      // Toggle selection off/on
      await page.getByRole('button', { name: 'Deselect All' }).click();
      await page.locator('text=Batch Capture (0 Shots)').waitFor({ state: 'visible' });
      await page.getByRole('button', { name: 'Select All' }).click();
      await page.locator('text=Batch Capture (9 Shots)').waitFor({ state: 'visible' });

      // Start batch capture -> single job with urls array -> click Cancel Batch Capture
      await page.getByRole('button', { name: /Batch Capture \(9 Shots\)/i }).click();
      const cancelBtn = page.getByRole('button', { name: /Cancel Batch Capture/i });
      await cancelBtn.waitFor({ state: 'visible' });
      expect(state.startedJobs.at(-1)?.urls?.length).toBe(3);

      await cancelBtn.click();
      await page.locator('#tabpanel-crawler [role="status"]', { hasText: /cancelled/i }).waitFor({ state: 'visible' });
      expect(state.cancelledJobIds).toContain('job-1');
      expect(await page.getByRole('tab', { name: 'Full Site' }).getAttribute('aria-selected')).toBe('true');

      // Preserves discovered pages across tabs, resets on URL change
      await page.getByRole('tab', { name: 'Studio' }).click();
      await page.getByRole('tab', { name: 'Full Site' }).click();
      await page.locator('text=Discovered Pages (3)').waitFor({ state: 'visible' });
      await page.getByRole('textbox', { name: 'Website URL' }).fill('https://example.org');
      await page.locator('text=Discovered Pages (0)').waitFor({ state: 'visible' });

      expect(pageErrors).toEqual([]);
    } finally {
      await context.close();
    }
  });

  it('GalleryPanel supports server pagination, distinct zero-filter state, keyboard Lightbox Escape/focus restore, Delete confirmation, and export error alerts', async () => {
    const context = await browser.newContext({ viewport: { width: 375, height: 812 } });
    const page = await context.newPage();
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const seed = Array.from({ length: 30 }, (_, idx) => makeSampleCapture(idx + 1));

    try {
      const state = await installWorkspaceMocks(page, seed);
      await page.goto(viteBaseUrl, { waitUntil: 'networkidle' });
      await page.getByRole('tab', { name: 'Gallery' }).click();

      // 1. Server pagination (24 per page out of 30)
      await page.locator('text=Showing 1–24 of 30 · Page 1 of 2').waitFor({ state: 'visible' });
      expect(await page.locator('article.gallery-card').count()).toBe(24);
      await page.getByRole('button', { name: 'Next' }).click();
      await page.locator('text=Showing 25–30 of 30 · Page 2 of 2').waitFor({ state: 'visible' });
      expect(await page.locator('article.gallery-card').count()).toBe(6);
      await page.getByRole('button', { name: 'Previous' }).click();
      await page.locator('text=Showing 1–24 of 30 · Page 1 of 2').waitFor({ state: 'visible' });

      // 2. Zero-filter state shows "No matching captures" + Clear Filters (never "No Captures Stored Yet")
      const searchInput = page.locator('#gallery-search-input');
      await searchInput.fill('nonexistent-query-999');
      await page.locator('text=No matching captures').waitFor({ state: 'visible' });
      expect(await page.locator('text=No Captures Stored Yet').count()).toBe(0);
      await page.getByRole('button', { name: 'Clear Filters' }).click();
      await page.locator('text=Showing 1–24 of 30 · Page 1 of 2').waitFor({ state: 'visible' });

      // 3. Keyboard Lightbox trigger, 375px zero overflow with 64-char SHA-256, Escape + focus restore
      const firstPreviewBtn = page.locator('article.gallery-card').first().getByRole('button', { name: /Open full preview/i });
      await firstPreviewBtn.focus();
      await page.keyboard.press('Enter');
      const lightbox = page.getByRole('dialog');
      await lightbox.waitFor({ state: 'visible' });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      await page.keyboard.press('Escape');
      await lightbox.waitFor({ state: 'detached' });
      const focusedAfterLightbox = await page.evaluate(
        () => document.activeElement?.getAttribute('aria-label') ?? '',
      );
      expect(focusedAfterLightbox).toContain('Open full preview');

      // 4. Delete confirmation dialog (Escape/Cancel keeps card; Confirm Delete awaits API & detaches card)
      const firstDeleteBtn = page.locator('article.gallery-card').first().getByRole('button', { name: /^Delete /i });
      await firstDeleteBtn.click();
      const deleteDialog = page.getByRole('alertdialog');
      await deleteDialog.waitFor({ state: 'visible' });
      await page.keyboard.press('Escape');
      await deleteDialog.waitFor({ state: 'detached' });
      expect(state.deletedIds.length).toBe(0);

      await firstDeleteBtn.click();
      await deleteDialog.waitFor({ state: 'visible' });
      await deleteDialog.getByRole('button', { name: 'Confirm Delete' }).click();
      await deleteDialog.waitFor({ state: 'detached' });
      expect(state.deletedIds.length).toBe(1);
      await page.locator('text=Showing 1–24 of 29 · Page 1 of 2').waitFor({ state: 'visible' });

      // 5. Export ZIP failure renders role="alert" without unhandled rejection
      state.next500OnExport = true;
      await page.getByRole('button', { name: /Export All ZIP/i }).click();
      await page.locator('#tabpanel-gallery [role="alert"]').waitFor({ state: 'visible' });

      expect(pageErrors).toEqual([]);
    } finally {
      await context.close();
    }
  });

  it('SecurityCenter shows empty audit state, confirms Purge before deleting, surfaces errors, and recovers cleanly from 401 without unhandled rejections', async () => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    try {
      const state = await installWorkspaceMocks(page, [makeSampleCapture(1), makeSampleCapture(2)]);
      await page.goto(viteBaseUrl, { waitUntil: 'networkidle' });
      await page.getByRole('tab', { name: 'Security' }).click();

      // 1. Empty audit log state
      await page.locator('text=No security events recorded yet').waitFor({ state: 'visible' });

      // 2. Rotate secret shows token WITHOUT .screnner/session.token
      await page.getByRole('button', { name: /Rotate Session Secret/i }).click();
      await page.locator('text=New Session Unlock Token Generated').waitFor({ state: 'visible' });
      expect(await page.evaluate(() => document.body.innerText.includes('.screnner/session.token'))).toBe(false);

      // 3. Purge confirmation: Cancel aborts; 500 surfaces alert inside dialog; Confirm Purge clears captures
      await page.getByRole('button', { name: /Purge All Local Captures/i }).click();
      const purgeDialog = page.getByRole('alertdialog');
      await purgeDialog.waitFor({ state: 'visible' });
      await purgeDialog.getByRole('button', { name: 'Cancel' }).click();
      await purgeDialog.waitFor({ state: 'detached' });
      expect(state.purgedCount).toBe(0);

      state.next500OnPurge = true;
      await page.getByRole('button', { name: /Purge All Local Captures/i }).click();
      await purgeDialog.waitFor({ state: 'visible' });
      await purgeDialog.getByRole('button', { name: 'Confirm Purge' }).click();
      await purgeDialog.locator('[role="alert"]').waitFor({ state: 'visible' });

      await purgeDialog.getByRole('button', { name: 'Confirm Purge' }).click();
      await purgeDialog.waitFor({ state: 'detached' });
      expect(state.purgedCount).toBe(1);
      await page.locator('text=0 files (0 B)').waitFor({ state: 'visible' });
      await page.locator('text=LOCAL_DATA_PURGED').waitFor({ state: 'visible' });

      // 4. 401 on Rotate Session Secret returns smoothly to UnlockScreen with 0 pageerrors
      state.next401OnRotate = true;
      await page.getByRole('button', { name: /Rotate Session Secret/i }).click();
      await page.locator('#session-token-input').waitFor({ state: 'visible' });
      expect(pageErrors).toEqual([]);
    } finally {
      await context.close();
    }
  });

  it('GalleryPanel Delete modal and Lightbox wrap long unbroken deviceName without mobile 375x812 overflow or off-screen Dismiss button', async () => {
    const context = await browser.newContext({ viewport: { width: 375, height: 812 } });
    const page = await context.newPage();
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const longDeviceName = 'CustomUltraWideDesktopDisplayMonitorWithVeryLongModelIdentifier_3840x2160';
    const seed = [
      makeSampleCapture(1, {
        deviceName: longDeviceName,
        url: 'https://example.com/very-long-unbroken-segment/abcdefghijklmnopqrstuvwxyz0123456789',
        normalizedUrl: 'https://example.com/very-long-unbroken-segment/abcdefghijklmnopqrstuvwxyz0123456789',
      }),
    ];

    try {
      await installWorkspaceMocks(page, seed);
      await page.goto(viteBaseUrl, { waitUntil: 'networkidle' });
      await page.getByRole('tab', { name: 'Gallery' }).click();

      // Open Delete confirmation dialog and verify zero internal overflow + visible Dismiss button
      await page.locator('article.gallery-card').first().getByRole('button', { name: /^Delete /i }).click();
      const deleteDialog = page.getByRole('alertdialog');
      await deleteDialog.waitFor({ state: 'visible' });

      const deleteMetrics = await page.evaluate(() => {
        const panel = document.querySelector('[role="alertdialog"] > div') as HTMLElement;
        const dismissBtn = document.querySelector(
          '[role="alertdialog"] button[aria-label="Dismiss dialog"]',
        ) as HTMLElement;
        const panelRect = panel.getBoundingClientRect();
        const btnRect = dismissBtn.getBoundingClientRect();
        return {
          docScrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          panelScrollWidth: panel.scrollWidth,
          panelClientWidth: panel.clientWidth,
          btnLeft: btnRect.left,
          btnRight: btnRect.right,
          panelRight: panelRect.right,
        };
      });

      expect(deleteMetrics.docScrollWidth).toBeLessThanOrEqual(deleteMetrics.innerWidth);
      expect(deleteMetrics.panelScrollWidth).toBeLessThanOrEqual(deleteMetrics.panelClientWidth);
      expect(deleteMetrics.btnLeft).toBeGreaterThanOrEqual(0);
      expect(deleteMetrics.btnRight).toBeLessThanOrEqual(deleteMetrics.innerWidth);
      expect(deleteMetrics.btnRight).toBeLessThanOrEqual(deleteMetrics.panelRight);

      await deleteDialog.getByRole('button', { name: 'Dismiss dialog' }).click();
      await deleteDialog.waitFor({ state: 'detached' });

      // Also verify Lightbox modal stays strictly inside 375x812 with the same long unbroken deviceName
      await page.locator('article.gallery-card').first().getByRole('button', { name: /Open full preview/i }).click();
      const lightbox = page.getByRole('dialog');
      await lightbox.waitFor({ state: 'visible' });

      const lightboxMetrics = await page.evaluate(() => {
        const panel = document.querySelector('[role="dialog"] > div') as HTMLElement;
        const closeBtn = document.querySelector('[role="dialog"] button[aria-label="Close lightbox"]') as HTMLElement;
        const btnRect = closeBtn.getBoundingClientRect();
        return {
          docScrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
          panelScrollWidth: panel.scrollWidth,
          panelClientWidth: panel.clientWidth,
          btnRight: btnRect.right,
        };
      });

      expect(lightboxMetrics.docScrollWidth).toBeLessThanOrEqual(lightboxMetrics.innerWidth);
      expect(lightboxMetrics.panelScrollWidth).toBeLessThanOrEqual(lightboxMetrics.panelClientWidth);
      expect(lightboxMetrics.btnRight).toBeLessThanOrEqual(lightboxMetrics.innerWidth);

      expect(pageErrors).toEqual([]);
    } finally {
      await context.close();
    }
  });

  it.each([
    ['mobile 375x812 with 1920x1080 preview at y=35', 375, 812, 1920, 1080, 35],
    ['desktop 1440x900 with 1920x1080 preview at y=35', 1440, 900, 1920, 1080, 35],
    ['mobile 375x812 with 780x844 preview at y=30', 375, 812, 780, 844, 30],
    ['desktop 1440x900 with 780x844 preview at y=30', 1440, 900, 780, 844, 30],
  ])(
    'RegionPicker clamps DOM Snap and Free Crop badges inside stage top on scaled previews (%s)',
    async (_label, vpWidth, vpHeight, docWidth, docHeight, targetY) => {
      const context = await browser.newContext({ viewport: { width: vpWidth, height: vpHeight } });
      const page = await context.newPage();
      const pageErrors: string[] = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));

      const svgPreview = `data:image/svg+xml,${encodeURIComponent(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${docWidth}" height="${docHeight}"><rect width="100%" height="100%" fill="#111111"/></svg>`,
      )}`;

      try {
        const state = await installWorkspaceMocks(page, []);
        state.inspectOverride = {
          viewportWidth: docWidth,
          viewportHeight: docHeight,
          documentWidth: docWidth,
          documentHeight: docHeight,
          previewDataUrl: svgPreview,
          elements: [
            {
              selector: '#near-top-section',
              tag: 'nav',
              label: 'Near Top Section',
              x: 40,
              y: targetY,
              width: Math.max(200, docWidth - 80),
              height: 48,
            },
          ],
        };

        await page.goto(viteBaseUrl, { waitUntil: 'networkidle' });
        await page.getByRole('tab', { name: 'Region' }).click();
        await page.getByRole('button', { name: /Load Page into Region Picker/i }).click();
        const previewImg = page.locator('img[alt^="Inspection preview"]');
        await previewImg.waitFor({ state: 'visible' });

        // 1. Focus DOM Snap overlay near top edge and verify badge does not clip above stage top
        const domBtn = page.getByRole('button', { name: /Select Near Top Section/i });
        await domBtn.focus();
        await domBtn.locator('span').waitFor({ state: 'visible' });

        const domMetrics = await previewImg.evaluate((img) => {
          const stage = img.parentElement!;
          const badge = stage.querySelector('button span')!;
          return {
            stageTop: stage.getBoundingClientRect().top,
            badgeTop: badge.getBoundingClientRect().top,
          };
        });
        expect(domMetrics.badgeTop).toBeGreaterThanOrEqual(domMetrics.stageTop);

        // 2. Switch to Free Crop and click at logical y = 35 to verify marquee badge also stays inside stage top
        await page.getByRole('button', { name: /Free Crop/i }).click();
        const stageBox = await previewImg.boundingBox();
        expect(stageBox).not.toBeNull();
        const clickY = stageBox!.y + (35 / docHeight) * stageBox!.height;
        await page.mouse.click(stageBox!.x + Math.min(40, stageBox!.width / 2), clickY);
        await page.locator('text=/W: \\d+px/').waitFor({ state: 'visible' });

        const marqueeMetrics = await previewImg.evaluate((img) => {
          const stage = img.parentElement!;
          const badge = stage.querySelector('div.pointer-events-none span')!;
          return {
            stageTop: stage.getBoundingClientRect().top,
            badgeTop: badge.getBoundingClientRect().top,
          };
        });
        expect(marqueeMetrics.badgeTop).toBeGreaterThanOrEqual(marqueeMetrics.stageTop);
        expect(pageErrors).toEqual([]);
      } finally {
        await context.close();
      }
    },
  );
});
