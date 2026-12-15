import { E2E_CONFIG } from '../../playwright.e2e.config.js';
import {
  apiRequest,
  apiUnlock,
  assert,
  assertEqual,
  assertNoHorizontalOverflow,
  clickStudioCapture,
  confirmIfDialogAppears,
  createUnlockedSession,
  ensureLocalhostToggle,
  fillTargetUrl,
  isJpegMagic,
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

export const TIER3_TESTS: readonly E2ETestCase[] = [
  {
    id: 'T3-01',
    tier: 3,
    feature: 'F2xF4',
    title: 'Localhost gate OFF triggers banner -> one-click Enable Localhost Mode -> retry capture succeeds',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await selectOnlyDevices(ui.page, ['iPhone SE']);
        await ensureLocalhostToggle(ui.page, false);
        await fillTargetUrl(ui.page, ctx.fixtures.url('/'));
        await clickStudioCapture(ui.page);
        await ui.page.locator('[role="alert"]').waitFor({ state: 'visible' });

        const recoverBtn = ui.page.getByRole('button', { name: /Enable Localhost Mode/i });
        await recoverBtn.waitFor({ state: 'visible', timeout: 3_000 });
        await recoverBtn.click();
        await ui.page.getByRole('button', { name: /LOCALHOST ON/i }).waitFor({ state: 'visible', timeout: 3_000 });

        await clickStudioCapture(ui.page);
        await waitForCaptureComplete(ui.page);
        await ui.page.locator('img[src^="/api/captures/"]').first().waitFor({ state: 'visible' });
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T3-02',
    tier: 3,
    feature: 'F3xF4',
    title: '[M1] iPhone Fold (Unfolded) + Landscape + Fold Hinge Crease + Framed WebP produces valid landscape WebP',
    tags: ['M1'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await selectOnlyDevices(ui.page, ['iPhone Fold Open']);
        await fillTargetUrl(ui.page, ctx.fixtures.url('/'));
        await ensureLocalhostToggle(ui.page, true);

        await ui.page.getByRole('button', { name: /PORTRAIT/i }).click();
        await ui.page.getByRole('button', { name: /LANDSCAPE/i }).waitFor({ state: 'visible' });
        await ui.page.locator('aside select').nth(0).selectOption('webp');
        const framedBox = ui.page.locator('label', { hasText: /Architectural Device Frame/i }).locator('input[type="checkbox"]');
        if (!(await framedBox.isChecked())) await framedBox.check();
        const creaseBox = ui.page.locator('label', { hasText: /Show Fold Hinge Crease/i }).locator('input[type="checkbox"]');
        if (!(await creaseBox.isChecked())) await creaseBox.check();

        await clickStudioCapture(ui.page);
        await waitForCaptureComplete(ui.page);
        const outputLine = await ui.page.locator('text=/Output:/').innerText();
        const dims = /(\d+)×(\d+)\s*px/.exec(outputLine);
        assert(dims !== null, `Expected Output dimensions, got: ${outputLine}`);
        assert(Number(dims[1]) > Number(dims[2]), `Expected landscape width > height, got ${dims[1]}x${dims[2]}`);

        const imgSrc = await ui.page.locator('img[src^="/api/captures/"]').first().getAttribute('src');
        assert(imgSrc !== null, 'Expected captured WebP image');
        const session = await createUnlockedSession(ctx);
        const fileRes = await apiRequest(session, 'GET', imgSrc);
        assert(isWebpMagic(fileRes.buffer), 'Expected valid RIFF/WEBP output');
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T3-03',
    tier: 3,
    feature: 'F3xF5',
    title: 'Create custom viewport (900x700 @2x) -> Region tab inspect -> capture DOM section at custom viewport',
    tags: ['baseline'],
    async run(ctx) {
      const uniqueName = `CustReg-${String(Date.now()).slice(-6)}`;
      const ui = await openUnlockedPage(ctx);
      let createdId: string | null = null;
      try {
        await ui.page.getByRole('button', { name: 'Custom Screen', exact: true }).click();
        const modal = ui.page.getByRole('dialog');
        await modal.waitFor({ state: 'visible' });
        await modal.locator('input[placeholder*="iPhone Fold"], input[type="text"]').first().fill(uniqueName);
        const numInputs = modal.locator('input[type="number"]');
        await numInputs.nth(0).fill('900');
        await numInputs.nth(1).fill('700');
        await modal.getByRole('button', { name: /Save Screen/i }).click();
        await modal.waitFor({ state: 'detached' });

        await fillTargetUrl(ui.page, ctx.fixtures.url('/'));
        await ensureLocalhostToggle(ui.page, true);
        await selectTab(ui.page, 'Region');
        await ui.page.locator('text=900×700 CSS px').or(ui.page.locator(`text=${uniqueName}`)).first().waitFor({ state: 'visible' });
        await ui.page.getByRole('button', { name: /Load Page into Region Picker/i }).click();
        await ui.page.locator('text=/900×\\d+ CSS px/').waitFor({ state: 'visible', timeout: 30_000 });

        await ui.page.locator('aside button').filter({ hasText: /#hero|section/i }).first().click();
        await ui.page.getByRole('button', { name: /Capture Selected Part/i }).click();
        await ui.page.locator('img[src^="/api/captures/"]').first().waitFor({ state: 'visible', timeout: 30_000 });

        const session = await createUnlockedSession(ctx);
        const devRes = await apiRequest(session, 'GET', '/api/devices');
        const presets = (devRes.json?.presets ?? []) as Array<{ id: string; name: string }>;
        createdId = presets.find((p) => p.name === uniqueName)?.id ?? null;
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
    id: 'T3-04',
    tier: 3,
    feature: 'F4xF5',
    title: 'DOM Snap capture in Region -> auto-switch to Studio -> JPEG + Framed + Padding re-capture',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await selectOnlyDevices(ui.page, ['Desktop 1080p']);
        await fillTargetUrl(ui.page, ctx.fixtures.url('/'));
        await ensureLocalhostToggle(ui.page, true);
        await selectTab(ui.page, 'Region');
        await ui.page.getByRole('button', { name: /Load Page into Region Picker/i }).click();
        await ui.page.locator('text=/Detected Sections/i').waitFor({ state: 'visible', timeout: 30_000 });
        await ui.page.locator('aside button').filter({ hasText: /#pricing|section/i }).first().click();
        await ui.page.getByRole('button', { name: /Capture Selected Part/i }).click();
        await ui.page.locator('img[src^="/api/captures/"]').first().waitFor({ state: 'visible', timeout: 30_000 });

        // Now in Studio: switch to CSS Part + padding + JPEG + Framed
        await ui.page.getByRole('button', { name: 'CSS Part' }).click();
        const padSlider = ui.page.locator('aside input[type="range"][max="80"]');
        await padSlider.fill('24');
        await ui.page.locator('aside select').nth(0).selectOption('jpeg');
        const framedBox = ui.page.locator('label', { hasText: /Architectural Device Frame/i }).locator('input[type="checkbox"]');
        if (!(await framedBox.isChecked())) await framedBox.check();

        await clickStudioCapture(ui.page);
        await waitForCaptureComplete(ui.page);
        const imgSrc = await ui.page.locator('img[src^="/api/captures/"]').first().getAttribute('src');
        assert(imgSrc !== null, 'Expected JPEG preview image');
        const session = await createUnlockedSession(ctx);
        const fileRes = await apiRequest(session, 'GET', imgSrc);
        assert(isJpegMagic(fileRes.buffer), 'Expected valid JPEG magic bytes');
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T3-05',
    tier: 3,
    feature: 'F3xF6',
    title: 'Apply Core Responsive (4) pack -> crawl /crawl/ (maxPages=3) -> batch capture creates 12 records',
    tags: ['baseline'],
    async run(ctx) {
      await withIsolatedServer(ctx.projectRoot, ctx.forbiddenPorts, async (srv) => {
        const ui = await openPageContext(ctx.browser, srv.baseUrl);
        try {
          await unlockViaUI(ui.page, srv.unlockToken);
          await ui.page.getByRole('button', { name: /Core Responsive \(4\)/i }).click();
          await fillTargetUrl(ui.page, ctx.fixtures.url('/crawl/'));
          await ensureLocalhostToggle(ui.page, true);

          await selectTab(ui.page, 'Full Site');
          await ui.page.locator('input[type="number"][max="15"]').fill('3');
          await ui.page.getByRole('button', { name: /Discover Site Routes/i }).click();
          await ui.page.locator('text=/Discovered Pages \\(3\\)/i').waitFor({ state: 'visible', timeout: 30_000 });
          await ui.page.locator('button:has-text("Batch Capture (12 Shots)")').waitFor({ state: 'visible' });

          await ui.page.getByRole('button', { name: /Batch Capture/i }).click();
          await ui.page.locator('input[placeholder*="Filter by URL"]').waitFor({ state: 'visible', timeout: 90_000 });
          const count = await ui.page.locator('article.gallery-card').count();
          assertEqual(count, 12, `Expected 3 pages * 4 devices = 12 Gallery records, got ${count}`);
        } finally {
          await ui.dispose();
        }
      });
    },
  },
  {
    id: 'T3-06',
    tier: 3,
    feature: 'F6xF7',
    title: 'Batch capture /crawl/ -> search & filter foldable -> select 2 -> Responsive Compare -> Export ZIP (2)',
    tags: ['baseline'],
    async run(ctx) {
      await withIsolatedServer(ctx.projectRoot, ctx.forbiddenPorts, async (srv) => {
        const { session } = await apiUnlock(srv.baseUrl, srv.unlockToken);
        assert(session !== null, 'Expected API unlock');
        await apiRequest(session, 'POST', '/api/capture', {
          url: ctx.fixtures.url('/crawl/about'),
          allowLocalhost: true,
          targets: [
            { deviceId: 'iphone-fold-unfolded', orientation: 'portrait' },
            { deviceId: 'iphone-fold-cover', orientation: 'portrait' },
            { deviceId: 'desktop-fhd', orientation: 'landscape' },
          ],
        });
        await apiRequest(session, 'POST', '/api/capture', {
          url: ctx.fixtures.url('/crawl/docs'),
          allowLocalhost: true,
          targets: [{ deviceId: 'iphone-fold-unfolded', orientation: 'portrait' }],
        });

        const ui = await openPageContext(ctx.browser, srv.baseUrl);
        try {
          await unlockViaUI(ui.page, srv.unlockToken);
          await selectTab(ui.page, 'Gallery');
          await ui.page.locator('input[placeholder*="Filter by URL"]').fill('/crawl/about');
          await ui.page.locator('select').filter({ hasText: 'All Media' }).selectOption('foldable');

          const cards = ui.page.locator('article.gallery-card');
          assertEqual(await cards.count(), 2, 'Expected exactly 2 foldable cards for /crawl/about');
          await cards.nth(0).locator('button[aria-label^="Select"]').click();
          await cards.nth(1).locator('button[aria-label^="Select"]').click();

          await ui.page.getByRole('button', { name: /Responsive Compare/i }).click();
          assertEqual(await ui.page.locator('div.gallery-card').count(), 2, 'Expected 2 cards in Compare mode');

          const zipBuf = await triggerAndAwaitDownload(ui.page, async () => {
            await ui.page.getByRole('button', { name: /Export ZIP \(2\)/i }).click();
            await confirmIfDialogAppears(ui.page, 'confirm');
          });
          const parsed = parseZipArchive(zipBuf);
          assert(parsed.valid && parsed.manifest !== null, 'Expected valid ZIP with manifest.json');
          assertEqual(parsed.manifest.count, 2, 'ZIP manifest count must equal 2');
        } finally {
          await ui.dispose();
        }
      });
    },
  },
  {
    id: 'T3-07',
    tier: 3,
    feature: 'F2xF8',
    title: 'Blocked SSRF & localhost captures increment totalBlockedAttempts and log CAPTURE_URL_BLOCKED in Security Center',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await ensureLocalhostToggle(ui.page, false);
        await fillTargetUrl(ui.page, ctx.fixtures.url('/'));
        await clickStudioCapture(ui.page);
        await ui.page.locator('[role="alert"]').waitFor({ state: 'visible' });

        await fillTargetUrl(ui.page, 'http://169.254.169.254/latest/meta-data/');
        await clickStudioCapture(ui.page);
        await ui.page.locator('[role="alert"]').waitFor({ state: 'visible' });

        await selectTab(ui.page, 'Security');
        await ui.page.getByRole('button', { name: /Refresh Audit/i }).click();
        const blockedText = await ui.page.locator('text=/\\d+ blocked/i').innerText();
        const blockedNum = Number((/(\d+)\s*blocked/i.exec(blockedText) ?? [])[1] ?? 0);
        assert(blockedNum >= 2, `Expected >=2 blocked attempts, got ${blockedNum}`);
        const tableText = await ui.page.locator('table').innerText();
        assert(tableText.includes('CAPTURE_URL_BLOCKED'), 'Expected CAPTURE_URL_BLOCKED event in Security Center');
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T3-08',
    tier: 3,
    feature: 'F1xF8xF7',
    title: 'Rotate Session Secret updates CSRF seamlessly so Gallery Export ZIP and Delete continue working',
    tags: ['baseline'],
    async run(ctx) {
      await withIsolatedServer(ctx.projectRoot, ctx.forbiddenPorts, async (srv) => {
        const { session } = await apiUnlock(srv.baseUrl, srv.unlockToken);
        assert(session !== null, 'Expected API unlock');
        await apiRequest(session, 'POST', '/api/capture', {
          url: ctx.fixtures.url('/'),
          allowLocalhost: true,
          targets: [
            { deviceId: 'iphone-se', orientation: 'portrait' },
            { deviceId: 'iphone-16', orientation: 'portrait' },
          ],
        });

        const ui = await openPageContext(ctx.browser, srv.baseUrl);
        try {
          await unlockViaUI(ui.page, srv.unlockToken);
          await selectTab(ui.page, 'Security');
          await ui.page.getByRole('button', { name: /Rotate Session Secret/i }).click();
          await ui.page.locator('text=/New Session Unlock Token/i').waitFor({ state: 'visible' });

          await selectTab(ui.page, 'Gallery');
          const zipBuf = await triggerAndAwaitDownload(ui.page, async () => {
            await ui.page.getByRole('button', { name: /Export (All )?ZIP/i }).click();
            await confirmIfDialogAppears(ui.page, 'confirm');
          });
          assert(parseZipArchive(zipBuf).valid, 'Export ZIP must succeed with rotated CSRF token');

          const firstCard = ui.page.locator('article.gallery-card').first();
          await firstCard.locator('button[title="Delete capture"], button[aria-label*="Delete" i]').first().click();
          await confirmIfDialogAppears(ui.page, 'confirm');
          assertEqual(await ui.page.locator('article.gallery-card').count(), 1, 'Delete must succeed with rotated CSRF token');
        } finally {
          await ui.dispose();
        }
      });
    },
  },
  {
    id: 'T3-09',
    tier: 3,
    feature: 'F1xF8',
    title: 'Rotate -> Lock -> fail unlock with old token -> unlock with new token preserves prior captures',
    tags: ['baseline'],
    async run(ctx) {
      await withIsolatedServer(ctx.projectRoot, ctx.forbiddenPorts, async (srv) => {
        const oldToken = srv.unlockToken;
        const { session } = await apiUnlock(srv.baseUrl, oldToken);
        assert(session !== null, 'Expected API unlock');
        await apiRequest(session, 'POST', '/api/capture', {
          url: ctx.fixtures.url('/'),
          allowLocalhost: true,
          targets: [{ deviceId: 'iphone-se', orientation: 'portrait' }],
        });

        const ui = await openPageContext(ctx.browser, srv.baseUrl);
        try {
          await unlockViaUI(ui.page, oldToken);
          await selectTab(ui.page, 'Security');
          await ui.page.getByRole('button', { name: /Rotate Session Secret/i }).click();
          await ui.page.locator('text=/New Session Unlock Token/i').waitFor({ state: 'visible' });
          const newToken = srv.refreshUnlockTokenFromDisk();
          assert(newToken !== oldToken, 'Disk token must reflect rotated secret');

          await ui.page.getByRole('button', { name: /Lock Session Now/i }).click();
          await ui.page.locator('#session-token-input').waitFor({ state: 'visible' });

          await ui.page.locator('#session-token-input').fill(oldToken);
          await ui.page.getByRole('button', { name: /Unlock/i }).click();
          await ui.page.locator('[role="alert"]').waitFor({ state: 'visible' });

          await unlockViaUI(ui.page, newToken);
          await selectTab(ui.page, 'Gallery');
          await ui.page.locator('article.gallery-card').first().waitFor({ state: 'visible' });
        } finally {
          await ui.dispose();
        }
      });
    },
  },
  {
    id: 'T3-10',
    tier: 3,
    feature: 'F4xF7xF9',
    title: 'Capture PDF + PNG in Studio -> switch light theme -> verify Gallery PDF card and PNG lightbox downloads',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await selectOnlyDevices(ui.page, ['iPhone SE']);
        await fillTargetUrl(ui.page, ctx.fixtures.url('/'));
        await ensureLocalhostToggle(ui.page, true);

        // Capture PDF
        await ui.page.locator('aside select').nth(0).selectOption('pdf');
        await clickStudioCapture(ui.page);
        await waitForCaptureComplete(ui.page);

        // Capture PNG
        await ui.page.locator('aside select').nth(0).selectOption('png');
        await clickStudioCapture(ui.page);
        await waitForCaptureComplete(ui.page);

        // Switch to light theme
        await ui.page.getByRole('button', { name: /Toggle color theme/i }).click();
        assertEqual(await ui.page.evaluate(() => document.documentElement.getAttribute('data-theme')), 'light', 'Expected light theme');

        await selectTab(ui.page, 'Gallery');
        const pdfLink = ui.page.locator('article.gallery-card', { hasText: /PDF/i }).first().locator('a[href*="download=1"]');
        const pdfHref = await pdfLink.getAttribute('href');
        assert(pdfHref !== null, 'Expected PDF download link in Gallery');

        const session = await createUnlockedSession(ctx);
        const pdfRes = await apiRequest(session, 'GET', pdfHref);
        assert(isPdfMagic(pdfRes.buffer), 'Gallery PDF link must serve valid %PDF-');

        // Open PNG card lightbox
        await ui.page.locator('article.gallery-card img').first().click();
        const dialog = ui.page.getByRole('dialog');
        await dialog.waitFor({ state: 'visible' });
        const rawHref = await dialog.getByRole('link', { name: /Download Original/i }).getAttribute('href');
        assert(rawHref !== null, 'Expected Download Original link');
        const pngRes = await apiRequest(session, 'GET', rawHref);
        assert(parsePngDimensions(pngRes.buffer) !== null, 'Gallery Lightbox download must serve valid PNG');
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T3-11',
    tier: 3,
    feature: 'F2xF5xF6',
    title: '[M2] Localhost error in Region -> one-click recovery -> switch to Full Site -> crawl succeeds',
    tags: ['M2'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await ensureLocalhostToggle(ui.page, false);
        await fillTargetUrl(ui.page, ctx.fixtures.url('/crawl/'));
        await selectTab(ui.page, 'Region');
        await ui.page.getByRole('button', { name: /Load Page into Region Picker/i }).click();
        await ui.page.locator('[role="alert"]').waitFor({ state: 'visible' });

        const recoverBtn = ui.page.getByRole('button', { name: /Enable Localhost Mode/i });
        await recoverBtn.waitFor({ state: 'visible', timeout: 3_000 });
        await recoverBtn.click();
        await ui.page.getByRole('button', { name: /LOCALHOST ON/i }).waitFor({ state: 'visible', timeout: 3_000 });

        await selectTab(ui.page, 'Full Site');
        await ui.page.getByRole('button', { name: /Discover Site Routes/i }).click();
        await ui.page.locator('text=/Discovered Pages \\(3\\)/i').waitFor({ state: 'visible', timeout: 30_000 });
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T3-12',
    tier: 3,
    feature: 'F5xF9',
    title: '[M2] Region selection survives tab switch and resets cleanly when top URL changes',
    tags: ['M2'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await fillTargetUrl(ui.page, ctx.fixtures.url('/'));
        await ensureLocalhostToggle(ui.page, true);
        await selectTab(ui.page, 'Region');
        await ui.page.getByRole('button', { name: /Load Page into Region Picker/i }).click();
        await ui.page.locator('text=/Detected Sections/i').waitFor({ state: 'visible', timeout: 30_000 });
        await ui.page.locator('aside button').filter({ hasText: /#hero|section/i }).first().click();
        await ui.page.locator('text=/px at \\(/i').waitFor({ state: 'visible' });

        await selectTab(ui.page, 'Studio');
        await selectTab(ui.page, 'Region');
        await ui.page.locator('text=/px at \\(/i').waitFor({ state: 'visible', timeout: 3_000 });

        await fillTargetUrl(ui.page, ctx.fixtures.url('/spa'));
        await ui.page.locator('text=/px at \\(/i').waitFor({ state: 'detached', timeout: 3_000 });
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T3-13',
    tier: 3,
    feature: 'F1xF4',
    title: '[M2] Clearing session cookie before Studio capture receives 401 and returns smoothly to UnlockScreen',
    tags: ['M2'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await fillTargetUrl(ui.page, ctx.fixtures.url('/'));
        await ensureLocalhostToggle(ui.page, true);
        await ui.context.clearCookies();
        await clickStudioCapture(ui.page);
        await ui.page.locator('#session-token-input').waitFor({ state: 'visible', timeout: 3_500 });
        assertEqual(ui.pageErrors.length, 0, `Unexpected pageErrors on 401 recovery: ${ui.pageErrors.join('; ')}`);
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T3-14',
    tier: 3,
    feature: 'F3xF7',
    title: '[M2] Mobile viewport (375px) switches tabs, opens Lightbox, dismisses with Escape with zero overflow',
    tags: ['M2'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      await apiRequest(session, 'POST', '/api/capture', {
        url: ctx.fixtures.url('/'),
        allowLocalhost: true,
        targets: [{ deviceId: 'iphone-se', orientation: 'portrait' }],
      });

      const ui = await openUnlockedPage(ctx, { viewport: E2E_CONFIG.viewports.mobile });
      try {
        await assertNoHorizontalOverflow(ui.page, 'Mobile Studio');
        await selectTab(ui.page, 'Gallery');
        await assertNoHorizontalOverflow(ui.page, 'Mobile Gallery');
        await ui.page.locator('article.gallery-card img').first().click();
        const dialog = ui.page.getByRole('dialog');
        await dialog.waitFor({ state: 'visible' });
        await ui.page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'detached', timeout: 3_000 });
        await selectTab(ui.page, 'Security');
        await assertNoHorizontalOverflow(ui.page, 'Mobile Security');
      } finally {
        await ui.dispose();
      }
    },
  },
];
