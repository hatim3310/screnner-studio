import {
  apiPollJobUntilDone,
  apiRequest,
  apiUnlock,
  assert,
  assertEqual,
  clickStudioCapture,
  confirmIfDialogAppears,
  createUnlockedSession,
  delay,
  ensureLocalhostToggle,
  fillTargetUrl,
  focusDeviceCard,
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

export const TIER1_TESTS: readonly E2ETestCase[] = [
  // =========================================================================
  // F1: Auth, Session Unlock & Security Boundary (6 tests)
  // =========================================================================
  {
    id: 'T1-F1-01',
    tier: 1,
    feature: 'F1',
    title: 'Unauthenticated visitor sees UnlockScreen and no workspace controls',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openPageContext(ctx.browser, ctx.server.baseUrl);
      try {
        await ui.page.locator('text=127.0.0.1 ONLY').waitFor({ state: 'visible' });
        await ui.page.locator('#session-token-input').waitFor({ state: 'visible' });
        await ui.page.getByRole('button', { name: /Unlock/i }).waitFor({ state: 'visible' });
        const navCount = await ui.page.locator('nav[aria-label="Workspace modes"]').count();
        assertEqual(navCount, 0, 'Workspace navigation must not render while locked');
        assertEqual(ui.pageErrors.length, 0, `Unexpected pageErrors: ${ui.pageErrors.join('; ')}`);
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T1-F1-02',
    tier: 1,
    feature: 'F1',
    title: 'Valid unlockToken unlocks workspace, sets HttpOnly SameSite=Strict cookie, reveals Studio',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openPageContext(ctx.browser, ctx.server.baseUrl);
      try {
        await unlockViaUI(ui.page, ctx.server.unlockToken);
        const cookies = await ui.context.cookies();
        const sid = cookies.find((c) => c.name === 'screnner_sid');
        assert(sid !== undefined, 'Expected screnner_sid session cookie');
        assertEqual(sid.httpOnly, true, 'Session cookie must be HttpOnly');
        assertEqual(sid.sameSite, 'Strict', 'Session cookie must be SameSite=Strict');
        await ui.page.locator('text=/Active Viewport Blueprint/i').waitFor({ state: 'visible' });
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T1-F1-03',
    tier: 1,
    feature: 'F1',
    title: 'Visiting /auth/bootstrap?token=<valid> sets session cookie and opens unlocked workspace',
    tags: ['baseline'],
    async run(ctx) {
      await withIsolatedServer(ctx.projectRoot, ctx.forbiddenPorts, async (srv) => {
        const ui = await openPageContext(ctx.browser, srv.baseUrl, { navigateTo: srv.bootstrapUrl });
        try {
          await ui.page.locator('nav[aria-label="Workspace modes"]').waitFor({ state: 'visible' });
          assert(new URL(ui.page.url()).pathname === '/', `Expected redirect to /, got ${ui.page.url()}`);
          const cookies = await ui.context.cookies();
          assert(cookies.some((c) => c.name === 'screnner_sid' && c.httpOnly), 'Bootstrap must set HttpOnly screnner_sid');
        } finally {
          await ui.dispose();
        }
      });
    },
  },
  {
    id: 'T1-F1-04',
    tier: 1,
    feature: 'F1',
    title: 'Reloading after unlock preserves authenticated session without re-prompting',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx, { freshSession: true });
      try {
        await ui.page.reload({ waitUntil: 'domcontentloaded' });
        await ui.page.locator('nav[aria-label="Workspace modes"]').waitFor({ state: 'visible' });
        const tokenInputCount = await ui.page.locator('#session-token-input').count();
        assertEqual(tokenInputCount, 0, 'Reload must not drop back to UnlockScreen');
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T1-F1-05',
    tier: 1,
    feature: 'F1',
    title: 'Clicking Lock session button revokes session and returns to UnlockScreen',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx, { freshSession: true });
      try {
        await ui.page.getByRole('button', { name: /Lock session/i }).click();
        await ui.page.locator('#session-token-input').waitFor({ state: 'visible' });
        const statusRes = await ui.page.evaluate(async () => {
          const r = await fetch('/api/devices');
          return r.status;
        });
        assertEqual(statusRes, 401, 'After logout, /api/devices must return 401');
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T1-F1-06',
    tier: 1,
    feature: 'F1',
    title: 'Authenticated responses enforce strict CSP, X-Frame-Options, nosniff, and Cache-Control',
    tags: ['baseline'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      const res = await apiRequest(session, 'GET', '/api/devices');
      assertEqual(res.status, 200, 'Expected 200 from /api/devices');
      const csp = res.headers.get('content-security-policy') ?? '';
      assert(csp.includes("default-src 'self'"), `Missing default-src 'self' in CSP: ${csp}`);
      assertEqual(res.headers.get('x-frame-options'), 'DENY', 'Expected X-Frame-Options: DENY');
      assertEqual(res.headers.get('x-content-type-options'), 'nosniff', 'Expected X-Content-Type-Options: nosniff');
      assertEqual(res.headers.get('cache-control'), 'no-store', 'Expected Cache-Control: no-store');
    },
  },

  // =========================================================================
  // F2: URL Validation, SSRF Protection & Localhost Toggle (5 tests)
  // =========================================================================
  {
    id: 'T1-F2-01',
    tier: 1,
    feature: 'F2',
    title: 'Top URL input accepts valid HTTP URL and reflects it in capture payload',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await selectOnlyDevices(ui.page, ['iPhone SE']);
        const target = ctx.fixtures.url('/');
        await fillTargetUrl(ui.page, target);
        await ensureLocalhostToggle(ui.page, true);
        const reqPromise = ui.page.waitForRequest(
          (req) => req.url().includes('/api/capture') && req.method() === 'POST',
        );
        await clickStudioCapture(ui.page);
        const req = await reqPromise;
        const payload = req.postDataJSON() as { url?: string };
        assertEqual(payload.url, target, 'Capture request payload must reflect entered URL');
        await waitForCaptureComplete(ui.page);
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T1-F2-02',
    tier: 1,
    feature: 'F2',
    title: 'Bare loopback hostname without scheme auto-normalizes to http:// and captures cleanly',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await selectOnlyDevices(ui.page, ['iPhone SE']);
        await fillTargetUrl(ui.page, `127.0.0.1:${ctx.fixtures.port}/`);
        await ensureLocalhostToggle(ui.page, true);
        await clickStudioCapture(ui.page);
        await waitForCaptureComplete(ui.page);
        const bannerText = await ui.page.locator('[role="status"]').first().innerText();
        assert(/Captured 1/i.test(bannerText), `Expected success banner, got: ${bannerText}`);
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T1-F2-03',
    tier: 1,
    feature: 'F2',
    title: 'Clicking LOCALHOST OFF toggles to LOCALHOST ON and permits local fixture capture',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await selectOnlyDevices(ui.page, ['iPhone SE']);
        const toggleBtn = ui.page.getByRole('button', { name: /LOCALHOST OFF/i });
        await toggleBtn.waitFor({ state: 'visible' });
        await toggleBtn.click();
        await ui.page.getByRole('button', { name: /LOCALHOST ON/i }).waitFor({ state: 'visible' });
        await fillTargetUrl(ui.page, ctx.fixtures.url('/'));
        await clickStudioCapture(ui.page);
        await waitForCaptureComplete(ui.page);
        await ui.page.locator('img[src^="/api/captures/"]').first().waitFor({ state: 'visible' });
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T1-F2-04',
    tier: 1,
    feature: 'F2',
    title: 'One-click Enable Localhost Mode button in Studio error banner clears error and flips toggle ON',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await ensureLocalhostToggle(ui.page, false);
        await fillTargetUrl(ui.page, ctx.fixtures.url('/'));
        await clickStudioCapture(ui.page);
        await ui.page.locator('[role="alert"]').waitFor({ state: 'visible' });
        const recoverBtn = ui.page.getByRole('button', { name: /Enable Localhost Mode/i });
        await recoverBtn.waitFor({ state: 'visible' });
        await recoverBtn.click();
        await ui.page.getByRole('button', { name: /LOCALHOST ON/i }).waitFor({ state: 'visible' });
        assertEqual(await ui.page.locator('[role="alert"]').count(), 0, 'Error banner should clear after enabling localhost');
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T1-F2-05',
    tier: 1,
    feature: 'F2',
    title: 'Capturing with Block Ad Trackers & Telemetry enabled succeeds cleanly',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await selectOnlyDevices(ui.page, ['iPhone SE']);
        await fillTargetUrl(ui.page, ctx.fixtures.url('/'));
        await ensureLocalhostToggle(ui.page, true);
        const checkbox = ui.page.locator('label', { hasText: /Block Ad Trackers/i }).locator('input[type="checkbox"]');
        if (!(await checkbox.isChecked())) {
          await checkbox.check();
        }
        await clickStudioCapture(ui.page);
        await waitForCaptureComplete(ui.page);
        assertEqual(await ui.page.locator('[role="alert"]').count(), 0, 'Expected no error alert');
      } finally {
        await ui.dispose();
      }
    },
  },

  // =========================================================================
  // F3: Responsive Device Presets (incl. iPhone Fold & Custom) (6 tests)
  // =========================================================================
  {
    id: 'T1-F3-01',
    tier: 1,
    feature: 'F3',
    title: 'Media bar displays All Media and all 6 category tabs with role="tab" and counts',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        const expectedTabs = [
          /All Media\s*\(\d+\)/i,
          /Foldables\s*\(6\)/i,
          /Smartphones\s*\(5\)/i,
          /Tablets\s*\(4\)/i,
          /Laptops\s*\(4\)/i,
          /Desktops & 4K\s*\(4\)/i,
          /TV & Social\s*\(4\)/i,
        ];
        for (const pat of expectedTabs) {
          const tab = ui.page.getByRole('tab', { name: pat });
          assertEqual(await tab.count(), 1, `Expected category tab matching ${pat.toString()}`);
        }
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T1-F3-02',
    tier: 1,
    feature: 'F3',
    title: 'Selecting Foldables tab filters ribbon to the 6 foldable presets including iPhone Fold',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await ui.page.getByRole('tab', { name: /Foldables/i }).click();
        const cards = ui.page.locator('.media-card');
        assertEqual(await cards.count(), 6, 'Foldables category must display 6 presets');
        await ui.page.locator('.media-card', { hasText: 'iPhone Fold Open' }).waitFor({ state: 'visible' });
        await ui.page.locator('.media-card', { hasText: 'iPhone Fold Cover' }).waitFor({ state: 'visible' });
        await ui.page.locator('.media-card', { hasText: '780×844' }).waitFor({ state: 'visible' });
        await ui.page.locator('.media-card', { hasText: '390×844' }).waitFor({ state: 'visible' });
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T1-F3-03',
    tier: 1,
    feature: 'F3',
    title: 'Applying Foldables Suite (5) pack updates selected count and Viewport Blueprint',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await ui.page.getByRole('button', { name: /Foldables Suite \(5\)/i }).click();
        await ui.page.locator('button:has-text("Capture (5)")').waitFor({ state: 'visible' });
        await ui.page.locator('text=5 Screens Queued').waitFor({ state: 'visible' });
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T1-F3-04',
    tier: 1,
    feature: 'F3',
    title: 'Toggling Orientation between PORTRAIT and LANDSCAPE swaps blueprint dimensions',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await focusDeviceCard(ui.page, 'iPhone Fold Open');
        await ui.page.locator('text=780 × 844 CSS px').waitFor({ state: 'visible' });
        await ui.page.getByRole('button', { name: /PORTRAIT/i }).click();
        await ui.page.getByRole('button', { name: /LANDSCAPE/i }).waitFor({ state: 'visible' });
        await ui.page.locator('text=844 × 780 CSS px').waitFor({ state: 'visible' });
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T1-F3-05',
    tier: 1,
    feature: 'F3',
    title: 'Creating a Custom Media Screen persists to SQLite and survives page reload',
    tags: ['baseline'],
    async run(ctx) {
      const uniqueName = `Cust-${String(Date.now()).slice(-6)}`;
      const ui = await openUnlockedPage(ctx);
      let createdId: string | null = null;
      try {
        await ui.page.getByRole('button', { name: 'Custom Screen', exact: true }).click();
        const modal = ui.page.getByRole('dialog');
        await modal.waitFor({ state: 'visible' });
        await modal.locator('input[placeholder*="iPhone Fold"], input[type="text"]').first().fill(uniqueName);
        const numInputs = modal.locator('input[type="number"]');
        await numInputs.nth(0).fill('888');
        await numInputs.nth(1).fill('666');
        await modal.getByRole('button', { name: /Save Screen/i }).click();
        await modal.waitFor({ state: 'detached' });

        await ui.page.locator('.media-card', { hasText: uniqueName }).waitFor({ state: 'visible' });
        await ui.page.reload({ waitUntil: 'domcontentloaded' });
        await ui.page.locator('.media-card', { hasText: uniqueName }).waitFor({ state: 'visible' });

        const session = await createUnlockedSession(ctx);
        const devRes = await apiRequest(session, 'GET', '/api/devices');
        const presets = (devRes.json?.presets ?? []) as Array<{ id: string; name: string }>;
        createdId = presets.find((p) => p.name === uniqueName)?.id ?? null;
        assert(createdId !== null, 'Custom preset must persist in GET /api/devices');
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
    id: 'T1-F3-06',
    tier: 1,
    feature: 'F3',
    title: 'Deleting a custom preset removes it from ribbon and GET /api/devices while keeping built-ins',
    tags: ['baseline'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      const uniqueName = `Del-${String(Date.now()).slice(-6)}`;
      const createRes = await apiRequest(session, 'POST', '/api/devices/custom', {
        name: uniqueName,
        category: 'tablet',
        width: 700,
        height: 900,
        dpr: 2,
        isMobile: false,
        hasTouch: true,
        isFoldable: false,
        foldAxis: null,
      });
      assertEqual(createRes.status, 201, 'Expected 201 creating custom preset');

      const ui = await openUnlockedPage(ctx);
      try {
        const card = ui.page.locator('.media-card', { hasText: uniqueName });
        await card.waitFor({ state: 'visible' });
        await card.locator('button[title="Delete custom screen"], button[aria-label*="Delete" i]').first().click();
        await confirmIfDialogAppears(ui.page, 'confirm');
        await card.waitFor({ state: 'detached' });

        const afterRes = await apiRequest(session, 'GET', '/api/devices');
        const presets = (afterRes.json?.presets ?? []) as Array<{ name: string }>;
        assert(!presets.some((p) => p.name === uniqueName), 'Deleted preset must be absent from /api/devices');
        assert(presets.length >= 27, 'All 27 built-in presets must remain intact');
      } finally {
        await ui.dispose();
      }
    },
  },

  // =========================================================================
  // F4: Capture Engine, Media Formats & Framing Modes (7 tests)
  // =========================================================================
  {
    id: 'T1-F4-01',
    tier: 1,
    feature: 'F4',
    title: 'Capturing in Viewport mode + PNG produces lossless PNG matching width*dpr x height*dpr',
    tags: ['baseline'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      const res = await apiRequest(session, 'POST', '/api/capture', {
        url: ctx.fixtures.url('/'),
        allowLocalhost: true,
        targets: [{ deviceId: 'iphone-fold-unfolded', orientation: 'portrait' }],
        mode: 'viewport',
        format: 'png',
        framed: false,
        showFoldCrease: false,
      });
      assertEqual(res.status, 201, 'Expected 201 capture response');
      const captures = (res.json?.captures ?? []) as Array<{
        id: string;
        outputWidth: number;
        outputHeight: number;
        sha256: string;
      }>;
      assertEqual(captures.length, 1, 'Expected 1 capture record');
      const cap = captures[0]!;
      assertEqual(cap.outputWidth, 780 * 3, 'Expected 2340px width');
      assertEqual(cap.outputHeight, 844 * 3, 'Expected 2532px height');
      assert(/^[a-f0-9]{64}$/.test(cap.sha256), 'Expected valid 64-char SHA-256');

      const fileRes = await apiRequest(session, 'GET', `/api/captures/${cap.id}/file`);
      assertEqual(fileRes.status, 200, 'Expected 200 serving PNG file');
      const dims = parsePngDimensions(fileRes.buffer);
      assert(dims !== null, 'Output must be valid PNG');
      assertEqual(dims.width, 2340, 'PNG IHDR width mismatch');
      assertEqual(dims.height, 2532, 'PNG IHDR height mismatch');
    },
  },
  {
    id: 'T1-F4-02',
    tier: 1,
    feature: 'F4',
    title: 'Capturing in Full Page mode on /tall captures height greater than viewport height',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await selectOnlyDevices(ui.page, ['iPhone SE']);
        await fillTargetUrl(ui.page, ctx.fixtures.url('/tall'));
        await ensureLocalhostToggle(ui.page, true);
        await ui.page.getByRole('button', { name: 'Full Page' }).click();
        await clickStudioCapture(ui.page);
        await waitForCaptureComplete(ui.page);
        const outputLine = await ui.page.locator('text=/Output:/').innerText();
        const match = /(\d+)×(\d+)\s*px/.exec(outputLine);
        assert(match !== null, `Expected Output dimensions text, got: ${outputLine}`);
        const height = Number(match[2]);
        assert(height > 667 * 2 * 5, `Expected tall full-page output height > 6670px, got ${height}`);
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T1-F4-03',
    tier: 1,
    feature: 'F4',
    title: 'Capturing WebP and JPEG formats produces valid image/webp and image/jpeg binaries',
    tags: ['baseline'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      for (const fmt of ['webp', 'jpeg'] as const) {
        const res = await apiRequest(session, 'POST', '/api/capture', {
          url: ctx.fixtures.url('/'),
          allowLocalhost: true,
          targets: [{ deviceId: 'iphone-se', orientation: 'portrait' }],
          mode: 'viewport',
          format: fmt,
          quality: 80,
          framed: false,
        });
        assertEqual(res.status, 201, `Expected 201 for format ${fmt}`);
        const captures = (res.json?.captures ?? []) as Array<{ id: string }>;
        const capId = captures[0]?.id ?? '';
        const fileRes = await apiRequest(session, 'GET', `/api/captures/${capId}/file`);
        assertEqual(fileRes.status, 200, `Expected 200 downloading ${fmt}`);
        assertEqual(fileRes.headers.get('content-type'), `image/${fmt}`, `Expected image/${fmt} MIME type`);
        if (fmt === 'webp') {
          assert(isWebpMagic(fileRes.buffer), 'Expected valid RIFF/WEBP magic bytes');
        } else {
          assert(isJpegMagic(fileRes.buffer), 'Expected valid JPEG magic bytes');
        }
      }
    },
  },
  {
    id: 'T1-F4-04',
    tier: 1,
    feature: 'F4',
    title: 'Capturing Vector PDF renders PDF Ready card and valid %PDF- attachment',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await selectOnlyDevices(ui.page, ['iPhone SE']);
        await fillTargetUrl(ui.page, ctx.fixtures.url('/'));
        await ensureLocalhostToggle(ui.page, true);
        await ui.page.locator('aside select').nth(0).selectOption('pdf');
        await clickStudioCapture(ui.page);
        await waitForCaptureComplete(ui.page);
        await ui.page.locator('text=/Vector PDF Ready/i').waitFor({ state: 'visible' });
        const href = await ui.page.locator('a:has-text("Download PDF")').getAttribute('href');
        assert(href && href.includes('/api/captures/'), `Expected download href, got ${String(href)}`);

        const session = await createUnlockedSession(ctx);
        const fileRes = await apiRequest(session, 'GET', href);
        assertEqual(fileRes.status, 200, 'Expected 200 for PDF download');
        assertEqual(fileRes.headers.get('content-type'), 'application/pdf', 'Expected application/pdf');
        assert((fileRes.headers.get('content-disposition') ?? '').includes('attachment'), 'Expected attachment disposition');
        assert(isPdfMagic(fileRes.buffer), 'Expected %PDF- magic bytes');
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T1-F4-05',
    tier: 1,
    feature: 'F4',
    title: 'Capturing with Architectural Device Frame increases output dimensions and passes PNG verification',
    tags: ['baseline'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      const res = await apiRequest(session, 'POST', '/api/capture', {
        url: ctx.fixtures.url('/'),
        allowLocalhost: true,
        targets: [{ deviceId: 'iphone-se', orientation: 'portrait', dpr: 2 }],
        mode: 'viewport',
        format: 'png',
        framed: true,
      });
      assertEqual(res.status, 201, 'Expected 201 for framed capture');
      const cap = ((res.json?.captures ?? []) as Array<{ id: string; outputWidth: number; outputHeight: number }>)[0]!;
      assert(cap.outputWidth > 375 * 2, `Framed outputWidth (${cap.outputWidth}) must exceed 750`);
      assert(cap.outputHeight > 667 * 2, `Framed outputHeight (${cap.outputHeight}) must exceed 1334`);
      const fileRes = await apiRequest(session, 'GET', `/api/captures/${cap.id}/file`);
      const dims = parsePngDimensions(fileRes.buffer);
      assert(dims !== null && dims.width === cap.outputWidth && dims.height === cap.outputHeight, 'Framed PNG dimensions mismatch');
    },
  },
  {
    id: 'T1-F4-06',
    tier: 1,
    feature: 'F4',
    title: 'Capturing iPhone Fold (Unfolded) with Show Fold Hinge Crease renders valid PNG and persists metadata',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await selectOnlyDevices(ui.page, ['iPhone Fold Open']);
        await fillTargetUrl(ui.page, ctx.fixtures.url('/'));
        await ensureLocalhostToggle(ui.page, true);
        const creaseBox = ui.page.locator('label', { hasText: /Show Fold Hinge Crease/i }).locator('input[type="checkbox"]');
        if (!(await creaseBox.isChecked())) await creaseBox.check();
        await clickStudioCapture(ui.page);
        await waitForCaptureComplete(ui.page);
        const imgSrc = await ui.page.locator('img[src^="/api/captures/"]').first().getAttribute('src');
        assert(imgSrc !== null, 'Expected captured image preview');
        const session = await createUnlockedSession(ctx);
        const fileRes = await apiRequest(session, 'GET', imgSrc);
        const dims = parsePngDimensions(fileRes.buffer);
        assert(dims !== null && dims.width === 2340 && dims.height === 2532, 'Expected 2340x2532 PNG for iPhone Fold Open');
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T1-F4-07',
    tier: 1,
    feature: 'F4',
    title: '[M1] Async job flow (POST /api/capture/jobs -> GET /api/capture/jobs/:id) completes with results',
    tags: ['M1'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      const startRes = await apiRequest(session, 'POST', '/api/capture/jobs', {
        url: ctx.fixtures.url('/'),
        allowLocalhost: true,
        targets: [
          { deviceId: 'iphone-se', orientation: 'portrait' },
          { deviceId: 'desktop-fhd', orientation: 'landscape' },
        ],
        mode: 'viewport',
        format: 'png',
      });
      assertEqual(startRes.status, 202, 'Expected 202 Accepted from POST /api/capture/jobs');
      const jobId = String(startRes.json?.jobId ?? '');
      assert(jobId.length > 0, 'Expected non-empty jobId');
      assertEqual(startRes.json?.totalSteps, 2, 'Expected totalSteps=2');

      const finalJob = await apiPollJobUntilDone(session, jobId);
      assertEqual(finalJob.status, 'completed', 'Expected job status=completed');
      assertEqual(finalJob.completedSteps, 2, 'Expected completedSteps=2');
      const results = (finalJob.results ?? []) as unknown[];
      assertEqual(results.length, 2, 'Expected 2 capture results from async job');
    },
  },

  // =========================================================================
  // F5: Region Picker (DOM Snap & Free Crop) (5 tests)
  // =========================================================================
  {
    id: 'T1-F5-01',
    tier: 1,
    feature: 'F5',
    title: 'Region tab loads preview image and Detected Sections list',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await fillTargetUrl(ui.page, ctx.fixtures.url('/'));
        await ensureLocalhostToggle(ui.page, true);
        await selectTab(ui.page, 'Region');
        await ui.page.getByRole('button', { name: /Load Page into Region Picker/i }).click();
        await ui.page.locator('img[alt^="Inspection preview"]').waitFor({ state: 'visible', timeout: 30_000 });
        await ui.page.locator('text=/Detected Sections \\(\\d+\\)/i').waitFor({ state: 'visible' });
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T1-F5-02',
    tier: 1,
    feature: 'F5',
    title: 'Selecting a detected DOM section in DOM Snap updates Active Selection readout',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await focusDeviceCard(ui.page, 'Desktop 1080p');
        await fillTargetUrl(ui.page, ctx.fixtures.url('/'));
        await ensureLocalhostToggle(ui.page, true);
        await selectTab(ui.page, 'Region');
        await ui.page.getByRole('button', { name: /Load Page into Region Picker/i }).click();
        await ui.page.locator('text=/Detected Sections/i').waitFor({ state: 'visible', timeout: 30_000 });
        const heroBtn = ui.page.locator('aside button').filter({ hasText: /#hero|section/i }).first();
        await heroBtn.click();
        await ui.page.locator('text=/px at \\(/i').waitFor({ state: 'visible' });
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T1-F5-03',
    tier: 1,
    feature: 'F5',
    title: 'Capturing a selected DOM section creates a mode=selector capture and displays in Studio',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await focusDeviceCard(ui.page, 'Desktop 1080p');
        await fillTargetUrl(ui.page, ctx.fixtures.url('/'));
        await ensureLocalhostToggle(ui.page, true);
        await selectTab(ui.page, 'Region');
        await ui.page.getByRole('button', { name: /Load Page into Region Picker/i }).click();
        await ui.page.locator('text=/Detected Sections/i').waitFor({ state: 'visible', timeout: 30_000 });
        await ui.page.locator('aside button').filter({ hasText: /#hero|section/i }).first().click();

        const reqPromise = ui.page.waitForRequest(
          (req) => req.url().includes('/api/capture') && req.method() === 'POST',
        );
        await ui.page.getByRole('button', { name: /Capture Selected Part/i }).click();
        const req = await reqPromise;
        const payload = req.postDataJSON() as { mode?: string; selector?: string };
        assertEqual(payload.mode, 'selector', 'Expected selector capture mode');
        assert(Boolean(payload.selector), 'Expected non-empty selector');
        await ui.page.locator('img[src^="/api/captures/"]').first().waitFor({ state: 'visible', timeout: 30_000 });
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T1-F5-04',
    tier: 1,
    feature: 'F5',
    title: 'Free Crop marquee drag updates X/Y/W/H readout and captures mode=clip',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await focusDeviceCard(ui.page, 'Desktop 1080p');
        await fillTargetUrl(ui.page, ctx.fixtures.url('/'));
        await ensureLocalhostToggle(ui.page, true);
        await selectTab(ui.page, 'Region');
        await ui.page.getByRole('button', { name: /Load Page into Region Picker/i }).click();
        const img = ui.page.locator('img[alt^="Inspection preview"]');
        await img.waitFor({ state: 'visible', timeout: 30_000 });

        await ui.page.getByRole('button', { name: /Free Crop/i }).click();
        const box = await img.boundingBox();
        assert(box !== null, 'Expected inspection preview bounding box');

        await ui.page.mouse.move(box.x + 20, box.y + 20);
        await ui.page.mouse.down();
        await ui.page.mouse.move(box.x + 180, box.y + 140, { steps: 5 });
        await ui.page.mouse.up();

        await ui.page.locator('text=/W: \\d+px/').waitFor({ state: 'visible' });
        const reqPromise = ui.page.waitForRequest(
          (req) => req.url().includes('/api/capture') && req.method() === 'POST',
        );
        await ui.page.getByRole('button', { name: /Capture Selected Part/i }).click();
        const req = await reqPromise;
        const payload = req.postDataJSON() as { mode?: string; clip?: { width: number; height: number } };
        assertEqual(payload.mode, 'clip', 'Expected clip capture mode');
        assert((payload.clip?.width ?? 0) >= 10 && (payload.clip?.height ?? 0) >= 10, 'Expected valid clip dimensions');
        await ui.page.locator('img[src^="/api/captures/"]').first().waitFor({ state: 'visible', timeout: 30_000 });
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T1-F5-05',
    tier: 1,
    feature: 'F5',
    title: 'Studio CSS Part mode with Padding > 0 captures expanded bounding box cleanly',
    tags: ['baseline'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      const baseRes = await apiRequest(session, 'POST', '/api/capture', {
        url: ctx.fixtures.url('/'),
        allowLocalhost: true,
        targets: [{ deviceId: 'desktop-fhd', orientation: 'landscape', dpr: 1 }],
        mode: 'selector',
        selector: '#hero',
        selectorPadding: 0,
      });
      assertEqual(baseRes.status, 201, 'Expected 201 for 0px padding selector capture');
      const baseCap = ((baseRes.json?.captures ?? []) as Array<{ outputWidth: number; outputHeight: number }>)[0]!;

      const padRes = await apiRequest(session, 'POST', '/api/capture', {
        url: ctx.fixtures.url('/'),
        allowLocalhost: true,
        targets: [{ deviceId: 'desktop-fhd', orientation: 'landscape', dpr: 1 }],
        mode: 'selector',
        selector: '#hero',
        selectorPadding: 24,
      });
      assertEqual(padRes.status, 201, 'Expected 201 for 24px padding selector capture');
      const padCap = ((padRes.json?.captures ?? []) as Array<{ outputWidth: number; outputHeight: number }>)[0]!;
      assert(padCap.outputWidth > baseCap.outputWidth, 'Padding must expand captured width');
      assert(padCap.outputHeight > baseCap.outputHeight, 'Padding must expand captured height');
    },
  },

  // =========================================================================
  // F6: Site Crawler & Multi-Page Batch Capture (5 tests)
  // =========================================================================
  {
    id: 'T1-F6-01',
    tier: 1,
    feature: 'F6',
    title: 'Discover Site Routes on /crawl/ enumerates same-origin pages and excludes external/binary links',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await fillTargetUrl(ui.page, ctx.fixtures.url('/crawl/'));
        await ensureLocalhostToggle(ui.page, true);
        await selectTab(ui.page, 'Full Site');
        await ui.page.getByRole('button', { name: /Discover Site Routes/i }).click();
        await ui.page.locator('text=/Discovered Pages \\(3\\)/i').waitFor({ state: 'visible', timeout: 30_000 });
        const body = await ui.page.locator('body').innerText();
        assert(body.includes('/crawl/about'), 'Expected /crawl/about in discovered routes');
        assert(body.includes('/crawl/docs'), 'Expected /crawl/docs in discovered routes');
        assert(!body.includes('example.org'), 'External link must be excluded');
        assert(!body.includes('binary.bin'), 'Binary link must be excluded');
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T1-F6-02',
    tier: 1,
    feature: 'F6',
    title: 'Link Depth 2 discovers nested /crawl/docs/api while Depth 1 stops at direct links',
    tags: ['baseline'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      const depth1 = await apiRequest(session, 'POST', '/api/crawl', {
        url: ctx.fixtures.url('/crawl/'),
        allowLocalhost: true,
        maxPages: 10,
        maxDepth: 1,
      });
      assertEqual(depth1.status, 200, 'Expected 200 on depth 1 crawl');
      const urls1 = ((depth1.json?.pages ?? []) as Array<{ url: string }>).map((p) => p.url);
      assert(!urls1.some((u) => u.endsWith('/crawl/docs/api')), 'Depth 1 must not reach /crawl/docs/api');

      const depth2 = await apiRequest(session, 'POST', '/api/crawl', {
        url: ctx.fixtures.url('/crawl/'),
        allowLocalhost: true,
        maxPages: 10,
        maxDepth: 2,
      });
      assertEqual(depth2.status, 200, 'Expected 200 on depth 2 crawl');
      const urls2 = ((depth2.json?.pages ?? []) as Array<{ url: string }>).map((p) => p.url);
      assert(urls2.some((u) => u.endsWith('/crawl/docs/api')), 'Depth 2 must discover /crawl/docs/api');
    },
  },
  {
    id: 'T1-F6-03',
    tier: 1,
    feature: 'F6',
    title: 'Select All / Deselect All and row checkboxes update Batch Capture shot count',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await selectOnlyDevices(ui.page, ['iPhone SE']);
        await fillTargetUrl(ui.page, ctx.fixtures.url('/crawl/'));
        await ensureLocalhostToggle(ui.page, true);
        await selectTab(ui.page, 'Full Site');
        await ui.page.getByRole('button', { name: /Discover Site Routes/i }).click();
        await ui.page.locator('text=/Discovered Pages \\(3\\)/i').waitFor({ state: 'visible', timeout: 30_000 });
        await ui.page.locator('button:has-text("Batch Capture (3 Shots)")').waitFor({ state: 'visible' });

        await ui.page.getByRole('button', { name: /Deselect All/i }).click();
        await ui.page.locator('button:has-text("Batch Capture (0 Shots)")').waitFor({ state: 'visible' });

        await ui.page.getByRole('button', { name: /Select All/i }).click();
        await ui.page.locator('button:has-text("Batch Capture (3 Shots)")').waitFor({ state: 'visible' });

        await ui.page.locator('button', { hasText: '/crawl/about' }).first().click();
        await ui.page.locator('button:has-text("Batch Capture (2 Shots)")').waitFor({ state: 'visible' });
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T1-F6-04',
    tier: 1,
    feature: 'F6',
    title: 'Running Batch Capture captures all checked pages and opens Gallery with new records',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await selectOnlyDevices(ui.page, ['iPhone SE']);
        await fillTargetUrl(ui.page, ctx.fixtures.url('/crawl/'));
        await ensureLocalhostToggle(ui.page, true);
        await selectTab(ui.page, 'Full Site');
        await ui.page.getByRole('button', { name: /Discover Site Routes/i }).click();
        await ui.page.locator('text=/Discovered Pages \\(3\\)/i').waitFor({ state: 'visible', timeout: 30_000 });

        await ui.page.getByRole('button', { name: /Batch Capture/i }).click();
        await ui.page.locator('input[placeholder*="Filter by URL"]').waitFor({ state: 'visible', timeout: 60_000 });
        const articleCount = await ui.page.locator('article.gallery-card').count();
        assert(articleCount >= 3, `Expected >=3 captured records in Gallery, got ${articleCount}`);
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T1-F6-05',
    tier: 1,
    feature: 'F6',
    title: '[M1] Cancelling an in-flight async job transitions status to cancelled cleanly',
    tags: ['M1'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      const startRes = await apiRequest(session, 'POST', '/api/capture/jobs', {
        url: ctx.fixtures.url('/'),
        allowLocalhost: true,
        targets: [
          { deviceId: 'iphone-se', orientation: 'portrait' },
          { deviceId: 'iphone-16', orientation: 'portrait' },
          { deviceId: 'desktop-fhd', orientation: 'landscape' },
        ],
        mode: 'viewport',
        format: 'png',
        waitMs: 1500,
      });
      assertEqual(startRes.status, 202, 'Expected 202 Accepted starting async job');
      const jobId = String(startRes.json?.jobId ?? '');

      const cancelRes = await apiRequest(session, 'DELETE', `/api/capture/jobs/${encodeURIComponent(jobId)}`);
      assert(cancelRes.status === 200 || cancelRes.status === 202, `Expected 200/202 cancelling job, got ${cancelRes.status}`);

      const finalJob = await apiPollJobUntilDone(session, jobId);
      assertEqual(finalJob.status, 'cancelled', 'Expected cancelled job status');
    },
  },

  // =========================================================================
  // F7: Gallery, Compare, Search/Filter & ZIP Export (6 tests)
  // =========================================================================
  {
    id: 'T1-F7-01',
    tier: 1,
    feature: 'F7',
    title: 'Gallery displays captured items with device name, mode badge, normalized URL, dimensions, and size',
    tags: ['baseline'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      const capRes = await apiRequest(session, 'POST', '/api/capture', {
        url: ctx.fixtures.url('/'),
        allowLocalhost: true,
        targets: [{ deviceId: 'iphone-fold-unfolded', orientation: 'portrait' }],
        mode: 'viewport',
        format: 'png',
      });
      assertEqual(capRes.status, 201, 'Expected 201 seeding Gallery capture');

      const ui = await openUnlockedPage(ctx);
      try {
        await selectTab(ui.page, 'Gallery');
        const card = ui.page.locator('article.gallery-card').first();
        await card.waitFor({ state: 'visible' });
        const text = await card.innerText();
        assert(text.includes('iPhone Fold'), `Expected device name on card, got: ${text}`);
        assert(/viewport/i.test(text), 'Expected mode badge on card');
        assert(text.includes(`127.0.0.1:${ctx.fixtures.port}`), 'Expected normalized URL on card');
        assert(/\d+×\d+\s*px/i.test(text), 'Expected output pixel dimensions on card');
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T1-F7-02',
    tier: 1,
    feature: 'F7',
    title: 'Search input and category dropdown filter gallery cards live',
    tags: ['baseline'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      const capRes = await apiRequest(session, 'POST', '/api/capture', {
        url: ctx.fixtures.url('/'),
        allowLocalhost: true,
        targets: [
          { deviceId: 'iphone-fold-unfolded', orientation: 'portrait' },
          { deviceId: 'desktop-fhd', orientation: 'landscape' },
        ],
        mode: 'viewport',
        format: 'png',
      });
      assertEqual(capRes.status, 201, 'Expected 201 seeding Gallery search captures');

      const ui = await openUnlockedPage(ctx);
      try {
        await selectTab(ui.page, 'Gallery');
        const search = ui.page.locator('input[placeholder*="Filter by URL"]');
        await search.fill('Desktop Full HD');
        const cards = ui.page.locator('article.gallery-card');
        const filteredCount = await cards.count();
        assert(filteredCount >= 1, 'Expected at least 1 Desktop Full HD match');
        for (let i = 0; i < filteredCount; i += 1) {
          assert((await cards.nth(i).innerText()).includes('Desktop Full HD'), 'Unexpected non-matching card');
        }

        await search.fill('');
        await ui.page.locator('select').filter({ hasText: 'All Media' }).selectOption('foldable');
        const foldCount = await cards.count();
        assert(foldCount >= 1, 'Expected foldable captures when filtering by foldable');
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T1-F7-03',
    tier: 1,
    feature: 'F7',
    title: 'Toggling Responsive Compare renders captures side-by-side in comparison grid',
    tags: ['baseline'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      const capRes = await apiRequest(session, 'POST', '/api/capture', {
        url: ctx.fixtures.url('/'),
        allowLocalhost: true,
        targets: [
          { deviceId: 'iphone-se', orientation: 'portrait' },
          { deviceId: 'desktop-fhd', orientation: 'landscape' },
        ],
        mode: 'viewport',
        format: 'png',
      });
      assertEqual(capRes.status, 201, 'Expected 201 seeding Compare captures');

      const ui = await openUnlockedPage(ctx);
      try {
        await selectTab(ui.page, 'Gallery');
        await ui.page.getByRole('button', { name: /Responsive Compare/i }).click();
        await ui.page.locator('div.gallery-card img').first().waitFor({ state: 'visible' });
        assert((await ui.page.locator('div.gallery-card').count()) >= 2, 'Compare grid must show >= 2 captures');
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T1-F7-04',
    tier: 1,
    feature: 'F7',
    title: 'Clicking a gallery card opens Lightbox showing full SHA-256, Download Original, Open Raw, and Close',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await selectTab(ui.page, 'Gallery');
        const cardImgArea = ui.page.locator('article.gallery-card > div').first();
        await cardImgArea.click();
        const dialog = ui.page.getByRole('dialog');
        await dialog.waitFor({ state: 'visible' });
        const txt = await dialog.innerText();
        assert(/SHA-256:\s*[a-f0-9]{64}/i.test(txt), 'Lightbox must display full 64-char SHA-256');
        await dialog.getByRole('link', { name: /Download Original/i }).waitFor({ state: 'visible' });
        await dialog.getByRole('link', { name: /Open Raw/i }).waitFor({ state: 'visible' });
        await dialog.getByRole('button', { name: /Close/i }).click();
        await dialog.waitFor({ state: 'detached' });
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T1-F7-05',
    tier: 1,
    feature: 'F7',
    title: 'Export All ZIP returns valid application/zip containing images and manifest.json',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await selectTab(ui.page, 'Gallery');
        const buf = await triggerAndAwaitDownload(ui.page, async () => {
          await ui.page.getByRole('button', { name: /Export (All )?ZIP/i }).click();
          await confirmIfDialogAppears(ui.page, 'confirm');
        });
        const parsed = parseZipArchive(buf);
        assert(parsed.valid, 'Downloaded ZIP must be a valid PK archive');
        assert(parsed.manifest !== null, 'ZIP must contain valid manifest.json');
        assert(parsed.files.some((f) => /\.(png|webp|jpeg|pdf)$/.test(f)), 'ZIP must contain capture asset files');
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T1-F7-06',
    tier: 1,
    feature: 'F7',
    title: 'Deleting a single capture removes it from Gallery and returns 404 on /api/captures/:id/file',
    tags: ['baseline'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      const uniqueUrl = ctx.fixtures.url('/?del_test=1');
      const capRes = await apiRequest(session, 'POST', '/api/capture', {
        url: uniqueUrl,
        allowLocalhost: true,
        targets: [{ deviceId: 'iphone-se', orientation: 'portrait' }],
        mode: 'viewport',
        format: 'png',
      });
      const capId = ((capRes.json?.captures ?? []) as Array<{ id: string }>)[0]!.id;

      const ui = await openUnlockedPage(ctx);
      try {
        await selectTab(ui.page, 'Gallery');
        await ui.page.locator('input[placeholder*="Filter by URL"]').fill('del_test=1');
        const card = ui.page.locator('article.gallery-card').first();
        await card.waitFor({ state: 'visible' });
        await card.locator('button[title="Delete capture"], button[aria-label*="Delete" i]').first().click();
        await confirmIfDialogAppears(ui.page, 'confirm');
        await card.waitFor({ state: 'detached' });

        const checkRes = await apiRequest(session, 'GET', `/api/captures/${capId}/file`);
        assertEqual(checkRes.status, 404, 'Deleted capture file must return 404');
      } finally {
        await ui.dispose();
      }
    },
  },

  // =========================================================================
  // F8: Security Center (Posture, Rotate, Lock, Purge, Audit) (5 tests)
  // =========================================================================
  {
    id: 'T1-F8-01',
    tier: 1,
    feature: 'F8',
    title: 'Security Center renders 6 posture cards showing loopback port, SSRF firewall, CSRF, and stats',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await selectTab(ui.page, 'Security');
        await ui.page.locator('text=Loopback Isolation').waitFor({ state: 'visible' });
        await ui.page.locator(`text=127.0.0.1:${ctx.server.port}`).waitFor({ state: 'visible' });
        await ui.page.locator('text=SSRF & Metadata Firewall').waitFor({ state: 'visible' });
        await ui.page.locator('text=Cryptographic Session + CSRF').waitFor({ state: 'visible' });
        await ui.page.locator('text=Blocked Threats / Local Storage').waitFor({ state: 'visible' });
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T1-F8-02',
    tier: 1,
    feature: 'F8',
    title: 'Rotate Session Secret generates new unlock token, updates CSRF, and allows subsequent mutations',
    tags: ['baseline'],
    async run(ctx) {
      await withIsolatedServer(ctx.projectRoot, ctx.forbiddenPorts, async (srv) => {
        const ui = await openPageContext(ctx.browser, srv.baseUrl);
        try {
          await unlockViaUI(ui.page, srv.unlockToken);
          await selectTab(ui.page, 'Security');
          await ui.page.getByRole('button', { name: /Rotate Session Secret/i }).click();
          await ui.page.locator('text=/New Session Unlock Token/i').waitFor({ state: 'visible' });

          // Subsequent mutation (purge) must work with rotated CSRF token without 403
          await ui.page.getByRole('button', { name: /Purge All Local Captures/i }).click();
          await confirmIfDialogAppears(ui.page, 'confirm');
          await ui.page.locator('text=LOCAL_DATA_PURGED').first().waitFor({ state: 'visible' });
        } finally {
          await ui.dispose();
        }
      });
    },
  },
  {
    id: 'T1-F8-03',
    tier: 1,
    feature: 'F8',
    title: 'Purge All Local Captures deletes all captures, resets Gallery count to 0, and logs LOCAL_DATA_PURGED',
    tags: ['baseline'],
    async run(ctx) {
      await withIsolatedServer(ctx.projectRoot, ctx.forbiddenPorts, async (srv) => {
        const { session } = await apiUnlock(srv.baseUrl, srv.unlockToken);
        assert(session !== null, 'Expected API unlock');
        await apiRequest(session, 'POST', '/api/capture', {
          url: ctx.fixtures.url('/'),
          allowLocalhost: true,
          targets: [{ deviceId: 'iphone-se', orientation: 'portrait' }],
          mode: 'viewport',
          format: 'png',
        });

        const ui = await openPageContext(ctx.browser, srv.baseUrl);
        try {
          await unlockViaUI(ui.page, srv.unlockToken);
          await selectTab(ui.page, 'Security');
          await ui.page.getByRole('button', { name: /Purge All Local Captures/i }).click();
          await confirmIfDialogAppears(ui.page, 'confirm');
          await ui.page.locator('text=LOCAL_DATA_PURGED').first().waitFor({ state: 'visible' });
          await ui.page.locator('text=/0 files/i').waitFor({ state: 'visible' });
          await ui.page.locator('nav[aria-label="Workspace modes"]').locator('text=Gallery (0)').waitFor({ state: 'visible' });
        } finally {
          await ui.dispose();
        }
      });
    },
  },
  {
    id: 'T1-F8-04',
    tier: 1,
    feature: 'F8',
    title: 'Lock Session Now in Security Center locks session and returns to UnlockScreen',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx, { freshSession: true });
      try {
        await selectTab(ui.page, 'Security');
        await ui.page.getByRole('button', { name: /Lock Session Now/i }).click();
        await ui.page.locator('#session-token-input').waitFor({ state: 'visible' });
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T1-F8-05',
    tier: 1,
    feature: 'F8',
    title: 'Refresh Audit displays recent SQLite audit events with severity and UTC timestamp',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await selectTab(ui.page, 'Security');
        await ui.page.getByRole('button', { name: /Refresh Audit/i }).click();
        const rows = ui.page.locator('table tbody tr');
        await rows.first().waitFor({ state: 'visible' });
        const tableText = await ui.page.locator('table').innerText();
        assert(tableText.includes('SESSION_UNLOCKED'), 'Expected SESSION_UNLOCKED event in audit log');
        assert(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(tableText), 'Expected UTC timestamp in audit log');
      } finally {
        await ui.dispose();
      }
    },
  },

  // =========================================================================
  // F9: Beginner UX, Branding, Responsive Layout & Console Hygiene (5 tests)
  // =========================================================================
  {
    id: 'T1-F9-01',
    tier: 1,
    feature: 'F9',
    title: 'Page title contains SCRENNER, webmanifest resolves 200, and header shows SCRENNER branding',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        const title = await ui.page.title();
        assert(title.includes('SCRENNER'), `Expected SCRENNER in page title, got: ${title}`);
        await ui.page.locator('header').locator('text=SCRENNER').waitFor({ state: 'visible' });
        const manifestHref = await ui.page.locator('link[rel="manifest"]').getAttribute('href');
        assert(manifestHref !== null, 'Expected manifest link in document head');
        const res = await ui.page.request.get(new URL(manifestHref, ctx.server.baseUrl).toString());
        assertEqual(res.status(), 200, 'Manifest must return 200');
        const manifestJson = (await res.json()) as { name?: string };
        assert((manifestJson.name ?? '').includes('SCRENNER'), 'Manifest name must include SCRENNER');
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T1-F9-02',
    tier: 1,
    feature: 'F9',
    title: 'Theme toggle switches data-theme between dark and light cleanly',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        const initial = await ui.page.evaluate(() => document.documentElement.getAttribute('data-theme'));
        assertEqual(initial, 'dark', 'Default theme must be dark');
        await ui.page.getByRole('button', { name: /Toggle color theme/i }).click();
        const afterLight = await ui.page.evaluate(() => document.documentElement.getAttribute('data-theme'));
        assertEqual(afterLight, 'light', 'Theme must toggle to light');
        await ui.page.getByRole('button', { name: /Toggle color theme/i }).click();
        const afterDark = await ui.page.evaluate(() => document.documentElement.getAttribute('data-theme'));
        assertEqual(afterDark, 'dark', 'Theme must toggle back to dark');
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T1-F9-03',
    tier: 1,
    feature: 'F9',
    title: 'DPR override, Site Theme, Zoom mode, and Settle Delay update capture output accurately',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await selectOnlyDevices(ui.page, ['iPhone Fold Open']);
        await fillTargetUrl(ui.page, ctx.fixtures.url('/'));
        await ensureLocalhostToggle(ui.page, true);

        const advancedBtn = ui.page.getByRole('button', { name: /Advanced Options/i });
        await advancedBtn.waitFor({ state: 'visible' });
        assertEqual(
          await advancedBtn.getAttribute('aria-expanded'),
          'false',
          'Advanced Options should start collapsed',
        );
        assertEqual(
          await ui.page.locator('#advanced-options-panel').count(),
          0,
          'Advanced options panel should be hidden while collapsed',
        );

        await advancedBtn.click();
        assertEqual(
          await advancedBtn.getAttribute('aria-expanded'),
          'true',
          'Advanced Options should expand on click',
        );
        await ui.page.locator('#advanced-options-panel').waitFor({ state: 'visible' });

        await ui.page.getByRole('button', { name: '1x', exact: true }).click();
        await ui.page.locator('aside select').nth(1).selectOption('dark');
        const settleInput = ui.page.locator('input[type="range"][max="5000"]');
        await settleInput.fill('200');

        await clickStudioCapture(ui.page);
        await waitForCaptureComplete(ui.page);
        await ui.page.locator('main strong', { hasText: '780×844 px' }).waitFor({ state: 'visible' });

        await ui.page.getByRole('button', { name: /100% Pixels/i }).click();
        await ui.page.getByRole('button', { name: /Fit Canvas/i }).waitFor({ state: 'visible' });
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T1-F9-04',
    tier: 1,
    feature: 'F9',
    title: '[M2] Navigating all 5 workspace tabs and primary controls produces zero pageerror or console.error',
    tags: ['M2'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await selectTab(ui.page, 'Studio');
        await delay(100);
        await selectTab(ui.page, 'Region');
        await delay(100);
        await selectTab(ui.page, 'Full Site');
        await delay(100);
        await selectTab(ui.page, 'Gallery');
        await delay(100);
        await selectTab(ui.page, 'Security');
        await delay(150);

        assertEqual(ui.pageErrors.length, 0, `Uncaught pageErrors: ${ui.pageErrors.join('; ')}`);
        assertEqual(ui.consoleErrors.length, 0, `Console errors: ${ui.consoleErrors.join('; ')}`);
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T1-F9-05',
    tier: 1,
    feature: 'F9',
    title: '[M2] Brand audit confirms SCRENNER title and zero legacy Batch Screener / .bat / .screnner/session.token strings',
    tags: ['M2'],
    async run(ctx) {
      const banned = ['Batch Screener', 'start-screnner.bat', '.screnner/session.token'];

      const ui = await openPageContext(ctx.browser, ctx.server.baseUrl);
      try {
        const title = await ui.page.title();
        assertEqual(title, 'SCRENNER — Responsive Web Capture Studio', `Unexpected title: ${title}`);
        const unlockText = await ui.page.locator('body').innerText();
        for (const term of banned) {
          assert(!unlockText.includes(term), `Banned legacy string "${term}" found on UnlockScreen`);
        }

        await unlockViaUI(ui.page, ctx.server.unlockToken);
        for (const tab of ['Studio', 'Region', 'Full Site', 'Gallery', 'Security'] as const) {
          await selectTab(ui.page, tab);
          const text = await ui.page.locator('body').innerText();
          for (const term of banned) {
            assert(!text.includes(term), `Banned legacy string "${term}" found in ${tab} tab`);
          }
        }
      } finally {
        await ui.dispose();
      }
    },
  },
];
