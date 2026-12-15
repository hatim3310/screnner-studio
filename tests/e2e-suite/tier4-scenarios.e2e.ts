import { E2E_CONFIG } from '../../playwright.e2e.config.js';
import {
  apiRequest,
  assert,
  assertEqual,
  assertNoHorizontalOverflow,
  clickStudioCapture,
  confirmIfDialogAppears,
  createUnlockedSession,
  ensureLocalhostToggle,
  fillTargetUrl,
  isPdfMagic,
  isWebpMagic,
  openPageContext,
  openUnlockedPage,
  parsePngDimensions,
  parseZipArchive,
  selectOnlyDevices,
  selectTab,
  triggerAndAwaitDownload,
  unlockViaUI,
  waitForCaptureComplete,
  withIsolatedServer,
  type E2ETestCase,
} from './harness.js';

export const TIER4_TESTS: readonly E2ETestCase[] = [
  {
    id: 'T4-01',
    tier: 4,
    feature: 'F1,F2,F3,F4,F7,F9',
    title: 'First-Time Designer Portfolio Audit (bootstrap -> localhost recovery -> Foldables Suite -> ZIP)',
    tags: ['baseline'],
    async run(ctx) {
      await withIsolatedServer(ctx.projectRoot, ctx.forbiddenPorts, async (srv) => {
        const ui = await openPageContext(ctx.browser, srv.baseUrl, { navigateTo: srv.bootstrapUrl });
        try {
          await ui.page.locator('nav[aria-label="Workspace modes"], [role="tablist"]').first().waitFor({ state: 'visible' });
          await fillTargetUrl(ui.page, ctx.fixtures.url('/'));
          await ensureLocalhostToggle(ui.page, false);

          // Trigger capture with localhost OFF -> recover via one-click Enable Localhost Mode
          await clickStudioCapture(ui.page);
          await ui.page.locator('[role="alert"]').waitFor({ state: 'visible' });
          await ui.page.getByRole('button', { name: /Enable Localhost Mode/i }).click();
          await ui.page.getByRole('button', { name: /LOCALHOST ON/i }).waitFor({ state: 'visible' });

          // Apply Foldables Suite (5) and capture in Viewport + PNG
          await ui.page.getByRole('button', { name: /Foldables Suite \(5\)/i }).click();
          await ui.page.locator('button:has-text("Capture (5)")').waitFor({ state: 'visible' });
          await ui.page.getByRole('button', { name: 'Viewport' }).click();
          await ui.page.locator('aside select').nth(0).selectOption('png');

          await clickStudioCapture(ui.page);
          await waitForCaptureComplete(ui.page, 90_000);

          // Toggle Zoom 100% Pixels <-> Fit Canvas
          await ui.page.getByRole('button', { name: /100% Pixels/i }).click();
          await ui.page.getByRole('button', { name: /Fit Canvas/i }).click();

          // Download ZIP (5) from Studio sub-bar
          const zipBuf = await triggerAndAwaitDownload(ui.page, async () => {
            await ui.page.getByRole('button', { name: /ZIP \(5\)/i }).click();
            await confirmIfDialogAppears(ui.page, 'confirm');
          });
          const parsed = parseZipArchive(zipBuf);
          assert(parsed.valid && parsed.manifest !== null, 'Expected valid ZIP archive with manifest.json');
          assertEqual(parsed.manifest.count, 5, 'Expected 5 captures in Foldables Suite ZIP manifest');
          assertEqual(ui.pageErrors.length, 0, `Unexpected pageErrors: ${ui.pageErrors.join('; ')}`);
        } finally {
          await ui.dispose();
        }
      });
    },
  },
  {
    id: 'T4-02',
    tier: 4,
    feature: 'F1,F3,F4,F5,F7',
    title: 'Landing Page Section & Custom Crop Delivery (DOM Snap + Free Crop Framed WebP -> Gallery SHA-256)',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await selectOnlyDevices(ui.page, ['iPhone 16 PM']);
        await fillTargetUrl(ui.page, ctx.fixtures.url('/'));
        await ensureLocalhostToggle(ui.page, true);

        // Step 1: DOM Snap #pricing
        await selectTab(ui.page, 'Region');
        await ui.page.getByRole('button', { name: /Load Page into Region Picker/i }).click();
        await ui.page.locator('text=/Detected Sections/i').waitFor({ state: 'visible', timeout: 30_000 });
        await ui.page.locator('aside button').filter({ hasText: /#pricing|section/i }).first().click();
        await ui.page.getByRole('button', { name: /Capture Selected Part/i }).click();
        await ui.page.locator('img[src^="/api/captures/"]').first().waitFor({ state: 'visible', timeout: 30_000 });

        // Step 2: Configure Framed WebP in Studio, then Free Crop in Region
        await ui.page.locator('aside select').nth(0).selectOption('webp');
        const framedBox = ui.page.locator('label', { hasText: /Architectural Device Frame/i }).locator('input[type="checkbox"]');
        if (!(await framedBox.isChecked())) await framedBox.check();

        await selectTab(ui.page, 'Region');
        const img = ui.page.locator('img[alt^="Inspection preview"]');
        if ((await img.count()) === 0) {
          await ui.page.getByRole('button', { name: /Load Page into Region Picker/i }).click();
          await img.waitFor({ state: 'visible', timeout: 30_000 });
        }
        await ui.page.getByRole('button', { name: /Free Crop/i }).click();
        const box = await img.boundingBox();
        assert(box !== null, 'Expected inspection image box');
        await ui.page.mouse.move(box.x + 16, box.y + 16);
        await ui.page.mouse.down();
        await ui.page.mouse.move(box.x + 200, box.y + 160, { steps: 5 });
        await ui.page.mouse.up();

        await ui.page.getByRole('button', { name: /Capture Selected Part/i }).click();
        await ui.page.locator('img[src^="/api/captures/"]').first().waitFor({ state: 'visible', timeout: 30_000 });
        const webpSrc = await ui.page.locator('img[src^="/api/captures/"]').first().getAttribute('src');
        assert(webpSrc !== null, 'Expected WebP capture preview');
        const session = await createUnlockedSession(ctx);
        const webpRes = await apiRequest(session, 'GET', webpSrc);
        assert(isWebpMagic(webpRes.buffer), 'Expected valid Framed WebP output');

        // Step 3: Verify in Gallery & Lightbox SHA-256
        await selectTab(ui.page, 'Gallery');
        await ui.page.locator('article.gallery-card img').first().click();
        const dialog = ui.page.getByRole('dialog');
        await dialog.waitFor({ state: 'visible' });
        const txt = await dialog.innerText();
        assert(/SHA-256:\s*[a-f0-9]{64}/i.test(txt), 'Lightbox must display valid 64-char SHA-256');
        await dialog.getByRole('button', { name: /Close/i }).click();
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T4-03',
    tier: 4,
    feature: 'F3,F4,F6,F7',
    title: 'Full-Site Multi-Breakpoint QA Sweep (depth=2 -> uncheck 1 route -> batch capture -> Foldable Compare ZIP)',
    tags: ['baseline'],
    async run(ctx) {
      await withIsolatedServer(ctx.projectRoot, ctx.forbiddenPorts, async (srv) => {
        const ui = await openPageContext(ctx.browser, srv.baseUrl);
        try {
          await unlockViaUI(ui.page, srv.unlockToken);
          await selectOnlyDevices(ui.page, ['iPhone Fold Open', 'Desktop 1080p']);
          await fillTargetUrl(ui.page, ctx.fixtures.url('/crawl/'));
          await ensureLocalhostToggle(ui.page, true);

          await selectTab(ui.page, 'Full Site');
          await ui.page.locator('input[type="number"][max="15"]').fill('5');
          await ui.page.locator('select').filter({ hasText: 'Depth 1' }).selectOption('2');
          await ui.page.getByRole('button', { name: /Discover Site Routes/i }).click();
          await ui.page.locator('text=/Discovered Pages \\(4\\)/i').waitFor({ state: 'visible', timeout: 30_000 });

          // Uncheck /crawl/docs/api -> 3 pages * 2 devices = 6 Shots
          await ui.page.locator('button', { hasText: '/crawl/docs/api' }).first().click();
          await ui.page.locator('button:has-text("Batch Capture (6 Shots)")').waitFor({ state: 'visible' });
          await ui.page.getByRole('button', { name: /Batch Capture/i }).click();

          await ui.page.locator('input[placeholder*="Filter by URL"]').waitFor({ state: 'visible', timeout: 90_000 });
          assertEqual(await ui.page.locator('article.gallery-card').count(), 6, 'Expected 6 records in Gallery');

          await ui.page.locator('select').filter({ hasText: 'All Media' }).selectOption('foldable');
          assertEqual(await ui.page.locator('article.gallery-card').count(), 3, 'Expected 3 foldable records');
          await ui.page.getByRole('button', { name: /Responsive Compare/i }).click();

          const zipBuf = await triggerAndAwaitDownload(ui.page, async () => {
            await ui.page.getByRole('button', { name: /Export All ZIP \(3\)/i }).click();
            await confirmIfDialogAppears(ui.page, 'confirm');
          });
          const parsed = parseZipArchive(zipBuf);
          assert(parsed.valid && parsed.manifest?.count === 3, 'Expected 3 foldable captures in exported ZIP');
        } finally {
          await ui.dispose();
        }
      });
    },
  },
  {
    id: 'T4-04',
    tier: 4,
    feature: 'F3,F4,F7,F9',
    title: '[M1] Custom Device + Tall Dark-Mode PDF & Framed PNG Audit on /tall',
    tags: ['M1'],
    async run(ctx) {
      const customName = `Audit-${String(Date.now()).slice(-6)}`;
      const ui = await openUnlockedPage(ctx);
      let createdId: string | null = null;
      try {
        await ui.page.getByRole('button', { name: 'Custom Screen', exact: true }).click();
        const modal = ui.page.getByRole('dialog');
        await modal.waitFor({ state: 'visible' });
        await modal.locator('input[placeholder*="iPhone Fold"], input[type="text"]').first().fill(customName);
        const numInputs = modal.locator('input[type="number"]');
        await numInputs.nth(0).fill('1024');
        await numInputs.nth(1).fill('768');
        await modal.locator('select').nth(1).selectOption('2');
        await modal.getByRole('button', { name: /Save Screen/i }).click();
        await modal.waitFor({ state: 'detached' });

        await selectOnlyDevices(ui.page, [customName]);
        await fillTargetUrl(ui.page, ctx.fixtures.url('/tall'));
        await ensureLocalhostToggle(ui.page, true);
        await ui.page.getByRole('button', { name: 'Full Page' }).click();
        await ui.page.locator('aside select').nth(1).selectOption('dark');
        await ui.page.locator('aside select').nth(0).selectOption('pdf');

        await clickStudioCapture(ui.page);
        await waitForCaptureComplete(ui.page, 60_000);
        await ui.page.locator('text=/Vector PDF Ready/i').waitFor({ state: 'visible' });
        const pdfHref = await ui.page.locator('a:has-text("Download PDF")').getAttribute('href');
        assert(pdfHref !== null, 'Expected Download PDF link');

        const session = await createUnlockedSession(ctx);
        const pdfRes = await apiRequest(session, 'GET', pdfHref);
        assert(isPdfMagic(pdfRes.buffer), 'Expected valid %PDF- for /tall dark-mode PDF');

        // Switch to PNG + Framed on /tall
        await ui.page.locator('aside select').nth(0).selectOption('png');
        const framedBox = ui.page.locator('label', { hasText: /Architectural Device Frame/i }).locator('input[type="checkbox"]');
        if (!(await framedBox.isChecked())) await framedBox.check();
        await clickStudioCapture(ui.page);
        await waitForCaptureComplete(ui.page, 60_000);

        const pngSrc = await ui.page.locator('img[src^="/api/captures/"]').first().getAttribute('src');
        assert(pngSrc !== null, 'Expected framed PNG preview on /tall');
        const pngRes = await apiRequest(session, 'GET', pngSrc);
        assert(pngRes.buffer.length > 1024 && parsePngDimensions(pngRes.buffer) !== null, 'Tall framed PNG must be non-zero valid PNG');

        // Delete custom preset after use
        const devRes = await apiRequest(session, 'GET', '/api/devices');
        createdId = ((devRes.json?.presets ?? []) as Array<{ id: string; name: string }>).find((p) => p.name === customName)?.id ?? null;
        const card = ui.page.locator('.media-card', { hasText: customName });
        await card.locator('button[title="Delete custom screen"], button[aria-label*="Delete" i]').first().click();
        await confirmIfDialogAppears(ui.page, 'confirm');
        await card.waitFor({ state: 'detached' });
        createdId = null;
      } finally {
        if (createdId) {
          const session = await createUnlockedSession(ctx);
          await apiRequest(session, 'DELETE', `/api/devices/custom/${createdId}`);
        }
        await ui.dispose();
      }
    },
  },
  {
    id: 'T4-05',
    tier: 4,
    feature: 'F1,F2,F7,F8',
    title: '[M1][M2] Security Incident & Session Recovery Workflow (SSRF attempts -> rotate -> re-unlock -> purge)',
    tags: ['M1', 'M2'],
    async run(ctx) {
      await withIsolatedServer(ctx.projectRoot, ctx.forbiddenPorts, async (srv) => {
        const oldToken = srv.unlockToken;
        const ui = await openPageContext(ctx.browser, srv.baseUrl);
        try {
          await unlockViaUI(ui.page, oldToken);
          await ensureLocalhostToggle(ui.page, true);

          for (const badTarget of ['http://10.0.0.5/', 'http://169.254.169.254/', ctx.fixtures.url('/redirect-imds')]) {
            await fillTargetUrl(ui.page, badTarget);
            await clickStudioCapture(ui.page);
            await ui.page.locator('[role="alert"]').waitFor({ state: 'visible', timeout: 15_000 });
          }

          await selectTab(ui.page, 'Security');
          const tableText = await ui.page.locator('table').innerText();
          assert(tableText.includes('CAPTURE_URL_BLOCKED') || tableText.includes('REDIRECT'), 'Expected blocked SSRF audit entries');

          await ui.page.getByRole('button', { name: /Rotate Session Secret/i }).click();
          await ui.page.locator('text=/New Session Unlock Token/i').waitFor({ state: 'visible' });
          const newToken = srv.refreshUnlockTokenFromDisk();

          await ui.page.getByRole('button', { name: /Lock Session Now/i }).click();
          await ui.page.locator('#session-token-input').fill(oldToken);
          await ui.page.getByRole('button', { name: /Unlock/i }).click();
          await ui.page.locator('[role="alert"]').waitFor({ state: 'visible' });

          await unlockViaUI(ui.page, newToken);
          await selectTab(ui.page, 'Security');
          await ui.page.getByRole('button', { name: /Purge All Local Captures/i }).click();
          const confirmed = await confirmIfDialogAppears(ui.page, 'confirm');
          assert(confirmed, 'Expected M2 purge confirmation dialog');
          await ui.page.locator('text=/0 files \\(0 B\\)/i').waitFor({ state: 'visible', timeout: 4_000 });
          await selectTab(ui.page, 'Gallery');
          await ui.page.locator('text=/No captures/i').waitFor({ state: 'visible', timeout: 3_000 });
        } finally {
          await ui.dispose();
        }
      });
    },
  },
  {
    id: 'T4-06',
    tier: 4,
    feature: 'F1,F3,F4,F7,F9',
    title: '[M2] Mobile-Viewport Reviewer Flow (375x812 -> accessible tabs -> capture -> Gallery Lightbox Escape)',
    tags: ['M2'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx, { viewport: E2E_CONFIG.viewports.mobile });
      try {
        await assertNoHorizontalOverflow(ui.page, 'Mobile Reviewer Studio');
        for (const tabName of ['Studio', 'Region', 'Full Site', 'Gallery', 'Security'] as const) {
          await ui.page.getByRole('tab', { name: new RegExp(tabName, 'i') }).waitFor({ state: 'visible', timeout: 3_000 });
        }

        await selectTab(ui.page, 'Studio');
        await selectOnlyDevices(ui.page, ['iPhone SE']);
        await fillTargetUrl(ui.page, ctx.fixtures.url('/'));
        await ensureLocalhostToggle(ui.page, true);
        await clickStudioCapture(ui.page);
        await waitForCaptureComplete(ui.page);
        await assertNoHorizontalOverflow(ui.page, 'Mobile Reviewer After Capture');

        await selectTab(ui.page, 'Gallery');
        await assertNoHorizontalOverflow(ui.page, 'Mobile Reviewer Gallery');
        await ui.page.locator('article.gallery-card img').first().click();
        const dialog = ui.page.getByRole('dialog');
        await dialog.waitFor({ state: 'visible' });
        await ui.page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'detached', timeout: 3_000 });

        await ui.page.getByRole('button', { name: /Toggle color theme/i }).click();
        assertEqual(await ui.page.evaluate(() => document.documentElement.getAttribute('data-theme')), 'light', 'Expected light theme');
        assertEqual(ui.pageErrors.length, 0, 'Zero pageErrors expected on mobile reviewer flow');
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T4-07',
    tier: 4,
    feature: 'F1,F4,F6,F9',
    title: '[M1][M2] Interrupted Job & Clean Restart (cancel mid-flight multi-device capture -> fresh single capture succeeds)',
    tags: ['M1', 'M2'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await ui.page.getByRole('button', { name: /Full Breakpoints \(7\)/i }).click();
        await fillTargetUrl(ui.page, ctx.fixtures.url('/'));
        await ensureLocalhostToggle(ui.page, true);
        await clickStudioCapture(ui.page);

        const cancelBtn = ui.page.getByRole('button', { name: /Cancel/i }).first();
        await cancelBtn.waitFor({ state: 'visible', timeout: 6_000 });
        await cancelBtn.click();
        await ui.page.locator('text=/cancelled|stopped/i').first().waitFor({ state: 'visible', timeout: 6_000 });

        await selectOnlyDevices(ui.page, ['iPhone SE']);
        await clickStudioCapture(ui.page);
        await waitForCaptureComplete(ui.page);
        await ui.page.locator('img[src^="/api/captures/"]').first().waitFor({ state: 'visible' });
        assertEqual(ui.pageErrors.length, 0, 'Zero pageErrors expected after job cancel & restart');
      } finally {
        await ui.dispose();
      }
    },
  },
];
