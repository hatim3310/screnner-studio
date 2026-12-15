import fs from 'node:fs';
import { E2E_CONFIG } from '../../playwright.e2e.config.js';
import {
  apiRequest,
  apiUnlock,
  assert,
  assertEqual,
  assertNoHorizontalOverflow,
  clickStudioCapture,
  computeContrastRatio,
  confirmIfDialogAppears,
  createUnlockedSession,
  ensureLocalhostToggle,
  extractErrorCode,
  extractErrorMessage,
  fillTargetUrl,
  openPageContext,
  openUnlockedPage,
  parsePngDimensions,
  rawHttpRequest,
  isWebpMagic,
  selectOnlyDevices,
  selectTab,
  unlockViaUI,
  waitForCaptureComplete,
  withIsolatedServer,
  type E2ETestCase,
} from './harness.js';

export const TIER2_TESTS: readonly E2ETestCase[] = [
  // =========================================================================
  // F1 Boundaries & Negative (6 tests)
  // =========================================================================
  {
    id: 'T2-F1-01',
    tier: 2,
    feature: 'F1',
    title: 'Empty or invalid unlock token shows inline role=alert error and /api/devices stays 401',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openPageContext(ctx.browser, ctx.server.baseUrl);
      try {
        await ui.page.getByRole('button', { name: /Unlock/i }).click();
        await ui.page.locator('[role="alert"]').waitFor({ state: 'visible' });

        await ui.page.locator('#session-token-input').fill('invalid-token-value-1234567890');
        await ui.page.getByRole('button', { name: /Unlock/i }).click();
        await ui.page.locator('[role="alert"]').waitFor({ state: 'visible' });

        const devRes = await apiRequest(ctx.server.baseUrl, 'GET', '/api/devices');
        assertEqual(devRes.status, 401, 'Unauthenticated /api/devices must return 401');
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T2-F1-02',
    tier: 2,
    feature: 'F1',
    title: 'Bootstrap token replay (second GET /auth/bootstrap) is rejected and redirects to /?auth=locked',
    tags: ['baseline'],
    async run(ctx) {
      await withIsolatedServer(ctx.projectRoot, ctx.forbiddenPorts, async (srv) => {
        const first = await apiRequest(srv.baseUrl, 'GET', srv.bootstrapUrl);
        assertEqual(first.status, 302, 'First bootstrap must 302 redirect');
        assertEqual(first.headers.get('location'), '/', 'First bootstrap must redirect to /');

        const replay = await apiRequest(srv.baseUrl, 'GET', srv.bootstrapUrl);
        assertEqual(replay.status, 302, 'Second bootstrap replay must redirect');
        assertEqual(replay.headers.get('location'), '/?auth=locked', 'Replay must redirect to /?auth=locked');
      });
    },
  },
  {
    id: 'T2-F1-03',
    tier: 2,
    feature: 'F1',
    title: 'Mutations missing or having wrong X-CSRF-Token return 403 CSRF_INVALID and log audit event',
    tags: ['baseline'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      const missingCsrf = await apiRequest(
        session,
        'POST',
        '/api/devices/custom',
        { name: 'CSRF Test', category: 'mobile', width: 390, height: 844, dpr: 2 },
        { omitCsrf: true },
      );
      assertEqual(missingCsrf.status, 403, 'Missing CSRF token must return 403');
      assertEqual(extractErrorCode(missingCsrf.json), 'CSRF_INVALID', 'Expected CSRF_INVALID error code');

      const badCsrf = await apiRequest(
        session,
        'POST',
        '/api/devices/custom',
        { name: 'CSRF Test 2', category: 'mobile', width: 390, height: 844, dpr: 2 },
        { headers: { 'X-CSRF-Token': 'wrong-csrf-token' } },
      );
      assertEqual(badCsrf.status, 403, 'Wrong CSRF token must return 403');
      assertEqual(extractErrorCode(badCsrf.json), 'CSRF_INVALID', 'Expected CSRF_INVALID error code');

      const posture = await apiRequest(session, 'GET', '/api/security/posture');
      const events = (posture.json?.events ?? []) as Array<{ eventType: string }>;
      assert(events.some((e) => e.eventType === 'CSRF_VALIDATION_FAILED'), 'Expected CSRF_VALIDATION_FAILED audit event');
    },
  },
  {
    id: 'T2-F1-04',
    tier: 2,
    feature: 'F1',
    title: 'Spoofed Host, Origin, or Sec-Fetch-Site: cross-site requests return 403',
    tags: ['baseline'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      const badHost = await rawHttpRequest(session.baseUrl, 'GET', '/api/devices', {
        Host: 'evil.com:4177',
        Cookie: session.cookie,
      });
      assertEqual(badHost.status, 403, 'Disallowed Host header must return 403');

      const badOrigin = await apiRequest(
        session,
        'POST',
        '/api/auth/logout',
        {},
        { overrideOrigin: 'https://evil.com' },
      );
      assertEqual(badOrigin.status, 403, 'Disallowed Origin header must return 403');

      const crossSite = await apiRequest(
        session,
        'POST',
        '/api/auth/logout',
        {},
        { headers: { 'Sec-Fetch-Site': 'cross-site' } },
      );
      assertEqual(crossSite.status, 403, 'Sec-Fetch-Site: cross-site must return 403');
    },
  },
  {
    id: 'T2-F1-05',
    tier: 2,
    feature: 'F1',
    title: 'Exceeding auth rate limit (>20 /api/auth/unlock requests/min) returns 429 RATE_LIMITED with Retry-After',
    tags: ['baseline'],
    async run(ctx) {
      await withIsolatedServer(ctx.projectRoot, ctx.forbiddenPorts, async (srv) => {
        let rateLimitedRes: { status: number; retryAfter: string | null; code: string } | null = null;
        for (let i = 0; i < 25; i += 1) {
          const res = await apiRequest(srv.baseUrl, 'POST', '/api/auth/unlock', { token: 'bad-token-attempt-123456' });
          if (res.status === 429) {
            rateLimitedRes = {
              status: res.status,
              retryAfter: res.headers.get('retry-after'),
              code: extractErrorCode(res.json),
            };
            break;
          }
        }
        assert(rateLimitedRes !== null, 'Expected 429 RATE_LIMITED after >20 auth unlock attempts');
        assertEqual(rateLimitedRes.code, 'RATE_LIMITED', 'Expected RATE_LIMITED error code');
        assert(Number(rateLimitedRes.retryAfter) >= 1, 'Expected valid Retry-After header');
      });
    },
  },
  {
    id: 'T2-F1-06',
    tier: 2,
    feature: 'F1',
    title: '[M2] Revoked/expired session (401 AUTH_REQUIRED) auto-transitions UI back to UnlockScreen',
    tags: ['M2'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await ui.context.clearCookies();
        await fillTargetUrl(ui.page, ctx.fixtures.url('/'));
        await ensureLocalhostToggle(ui.page, true);
        await clickStudioCapture(ui.page);
        await ui.page.locator('#session-token-input').waitFor({ state: 'visible', timeout: 3_500 });
      } finally {
        await ui.dispose();
      }
    },
  },

  // =========================================================================
  // F2 SSRF, URL Validation & Localhost Gate (7 tests)
  // =========================================================================
  {
    id: 'T2-F2-01',
    tier: 2,
    feature: 'F2',
    title: 'Capturing loopback URL with allowLocalhost=false fails and logs CAPTURE_URL_BLOCKED',
    tags: ['baseline'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      const res = await apiRequest(session, 'POST', '/api/capture', {
        url: ctx.fixtures.url('/'),
        allowLocalhost: false,
        targets: [{ deviceId: 'iphone-se', orientation: 'portrait' }],
      });
      assertEqual(res.status, 400, 'Expected 400 when allowLocalhost=false');
      assert(/localhost/i.test(extractErrorMessage(res.json)), 'Error must mention localhost gate');

      const posture = await apiRequest(session, 'GET', '/api/security/posture');
      const events = (posture.json?.events ?? []) as Array<{ eventType: string; targetUrl: string | null }>;
      assert(
        events.some((e) => e.eventType === 'CAPTURE_URL_BLOCKED'),
        'Expected CAPTURE_URL_BLOCKED event in audit log',
      );
    },
  },
  {
    id: 'T2-F2-02',
    tier: 2,
    feature: 'F2',
    title: 'Capturing SCRENNER own port with allowLocalhost=true is blocked (SELF_PORT_BLOCKED)',
    tags: ['baseline'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      const res = await apiRequest(session, 'POST', '/api/capture', {
        url: `http://127.0.0.1:${ctx.server.port}/`,
        allowLocalhost: true,
        targets: [{ deviceId: 'iphone-se', orientation: 'portrait' }],
      });
      assertEqual(res.status, 400, 'Expected 400 blocking self port');
      const msg = extractErrorMessage(res.json);
      assert(/belongs to SCRENNER|recursive self-capture|SELF_PORT_BLOCKED/i.test(msg), `Expected self-port block message, got: ${msg}`);
    },
  },
  {
    id: 'T2-F2-03',
    tier: 2,
    feature: 'F2',
    title: 'Private, metadata, CGNAT, and internal hostnames remain blocked even when allowLocalhost=true',
    tags: ['baseline'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      const blockedUrls = [
        'http://169.254.169.254/latest/meta-data/',
        'http://10.0.0.1/',
        'http://172.16.0.1/',
        'http://192.168.1.1/',
        'http://100.64.0.1/',
        'http://metadata.google.internal/',
        'http://169.254.169.254.nip.io/',
      ];
      for (const badUrl of blockedUrls) {
        const res = await apiRequest(session, 'POST', '/api/capture', {
          url: badUrl,
          allowLocalhost: true,
          targets: [{ deviceId: 'iphone-se', orientation: 'portrait' }],
        });
        assertEqual(res.status, 400, `Expected 400 blocking SSRF target ${badUrl}`);
      }
    },
  },
  {
    id: 'T2-F2-04',
    tier: 2,
    feature: 'F2',
    title: 'Forbidden protocols and embedded URL credentials are rejected (400)',
    tags: ['baseline'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      const rejected = [
        'file:///etc/passwd',
        'javascript:alert(1)',
        'ftp://example.com/file',
        'https://user:pass@example.com/',
      ];
      for (const badUrl of rejected) {
        const res = await apiRequest(session, 'POST', '/api/capture', {
          url: badUrl,
          allowLocalhost: true,
          targets: [{ deviceId: 'iphone-se', orientation: 'portrait' }],
        });
        assertEqual(res.status, 400, `Expected 400 rejecting unsafe URL: ${badUrl}`);
      }
    },
  },
  {
    id: 'T2-F2-05',
    tier: 2,
    feature: 'F2',
    title: '[M1] HTTP 302 redirects to IMDS, private IP, IPv6-mapped loopback, and disallowed loopback are blocked',
    tags: ['M1'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      const cases = [
        { route: '/redirect-imds', allowLocalhost: true },
        { route: '/redirect-private', allowLocalhost: true },
        { route: '/redirect-ipv6', allowLocalhost: true },
        { route: '/redirect-loopback', allowLocalhost: false },
      ];
      for (const c of cases) {
        const res = await apiRequest(session, 'POST', '/api/capture', {
          url: ctx.fixtures.url(c.route),
          allowLocalhost: c.allowLocalhost,
          targets: [{ deviceId: 'iphone-se', orientation: 'portrait' }],
        });
        const captures = (res.json?.captures ?? []) as unknown[];
        assertEqual(captures.length, 0, `Redirect SSRF ${c.route} must produce 0 captures`);
        assert(res.status === 400 || res.status === 422, `Expected 400/422 blocking ${c.route}, got ${res.status}`);
      }
    },
  },
  {
    id: 'T2-F2-06',
    tier: 2,
    feature: 'F2',
    title: '[M1] IPv6 transition, NAT64, 6to4, site-local, and discard addresses are blocked by urlGuard',
    tags: ['M1'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      const ipv6Targets = [
        'http://[::ffff:169.254.169.254]/',
        'http://[64:ff9b::127.0.0.1]/',
        'http://[2002:7f00:0001::]/',
        'http://[fec0::1]/',
        'http://[100::1]/',
      ];
      for (const u of ipv6Targets) {
        const res = await apiRequest(session, 'POST', '/api/capture', {
          url: u,
          allowLocalhost: true,
          targets: [{ deviceId: 'iphone-se', orientation: 'portrait' }],
        });
        assertEqual(res.status, 400, `Expected 400 blocking IPv6 SSRF address ${u}`);
      }
    },
  },
  {
    id: 'T2-F2-07',
    tier: 2,
    feature: 'F2',
    title: '[M1] Subresource IMDS/private fetch, WebSocket, and ServiceWorker attempts are blocked and logged',
    tags: ['M1'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      const res = await apiRequest(session, 'POST', '/api/capture', {
        url: ctx.fixtures.url('/subresource-ssrf'),
        allowLocalhost: true,
        targets: [{ deviceId: 'iphone-se', orientation: 'portrait' }],
        waitMs: 500,
      });
      assert(res.status === 201 || res.status === 422, `Unexpected status ${res.status}`);
      const posture = await apiRequest(session, 'GET', '/api/security/posture');
      const events = (posture.json?.events ?? []) as Array<{ eventType: string; detail: string }>;
      const hasWebsocketBlock = events.some((e) => e.eventType === 'WEBSOCKET_SSRF_BLOCKED');
      const hasImdsSubresourceBlock = events.some(
        (e) =>
          (e.eventType.includes('SUBREQUEST') || e.eventType.includes('SUBRESOURCE')) &&
          e.detail.includes('169.254.169.254'),
      );
      const hasPrivateSubresourceBlock = events.some(
        (e) =>
          (e.eventType.includes('SUBREQUEST') || e.eventType.includes('SUBRESOURCE')) &&
          e.detail.includes('192.168.1.1'),
      );
      assert(hasWebsocketBlock, 'Expected WEBSOCKET_SSRF_BLOCKED event in security audit log');
      assert(hasImdsSubresourceBlock, 'Expected subresource SSRF block event for 169.254.169.254 in security audit log');
      assert(hasPrivateSubresourceBlock, 'Expected subresource SSRF block event for 192.168.1.1 in security audit log');
    },
  },

  // =========================================================================
  // F3 Device Preset Boundaries (5 tests)
  // =========================================================================
  {
    id: 'T2-F3-01',
    tier: 2,
    feature: 'F3',
    title: 'Attempting to deselect the final remaining device preserves >= 1 selected device',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await selectOnlyDevices(ui.page, ['iPhone SE']);
        await ui.page.locator('button:has-text("Capture (1)")').waitFor({ state: 'visible' });
        const card = ui.page.locator('.media-card', { hasText: 'iPhone SE' }).first();
        const nestedToggle = card.locator('input[type="checkbox"], [aria-pressed]').first();
        if ((await nestedToggle.count()) > 0) {
          await nestedToggle.click();
        } else {
          await card.click();
        }
        await ui.page.locator('button:has-text("Capture (1)")').waitFor({ state: 'visible' });
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T2-F3-02',
    tier: 2,
    feature: 'F3',
    title: 'Custom preset API rejects out-of-bounds width, dpr, and 1-char name with 400',
    tags: ['baseline'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      const invalidPayloads = [
        { name: 'A', category: 'mobile', width: 390, height: 844, dpr: 2 },
        { name: 'Too Narrow', category: 'mobile', width: 199, height: 844, dpr: 2 },
        { name: 'Too Wide', category: 'desktop', width: 4097, height: 1080, dpr: 2 },
        { name: 'Bad DPR', category: 'mobile', width: 390, height: 844, dpr: 5 },
      ];
      for (const payload of invalidPayloads) {
        const res = await apiRequest(session, 'POST', '/api/devices/custom', payload);
        assertEqual(res.status, 400, `Expected 400 for invalid custom preset: ${JSON.stringify(payload)}`);
      }
    },
  },
  {
    id: 'T2-F3-03',
    tier: 2,
    feature: 'F3',
    title: 'Duplicate custom preset name returns 409 Conflict and shows inline modal error without closing modal',
    tags: ['baseline'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      const dupName = `Dup-${String(Date.now()).slice(-6)}`;
      const createRes = await apiRequest(session, 'POST', '/api/devices/custom', {
        name: dupName,
        category: 'mobile',
        width: 400,
        height: 800,
        dpr: 2,
      });
      assertEqual(createRes.status, 201, 'Initial custom preset creation must succeed');
      const createdId = ((createRes.json?.preset ?? {}) as { id?: string }).id ?? '';

      const ui = await openUnlockedPage(ctx);
      try {
        await ui.page.getByRole('button', { name: 'Custom Screen', exact: true }).click();
        const modal = ui.page.getByRole('dialog');
        await modal.waitFor({ state: 'visible' });
        await modal.locator('input[placeholder*="iPhone Fold"], input[type="text"]').first().fill(dupName);
        await modal.getByRole('button', { name: /Save Screen/i }).click();
        await modal.locator('text=/already exists/i').waitFor({ state: 'visible' });
        assertEqual(await modal.isVisible(), true, 'Modal must remain open on duplicate error');
      } finally {
        if (createdId) {
          await apiRequest(session, 'DELETE', `/api/devices/custom/${createdId}`);
        }
        await ui.dispose();
      }
    },
  },
  {
    id: 'T2-F3-04',
    tier: 2,
    feature: 'F3',
    title: 'Requesting >16 targets returns 400 and unknown deviceId returns 422',
    tags: ['baseline'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      const seventeenTargets = Array.from({ length: 17 }, () => ({ deviceId: 'iphone-se', orientation: 'portrait' }));
      const tooMany = await apiRequest(session, 'POST', '/api/capture', {
        url: ctx.fixtures.url('/'),
        allowLocalhost: true,
        targets: seventeenTargets,
      });
      assertEqual(tooMany.status, 400, 'Expected 400 for >16 device targets');

      const unknownDev = await apiRequest(session, 'POST', '/api/capture', {
        url: ctx.fixtures.url('/'),
        allowLocalhost: true,
        targets: [{ deviceId: 'nonexistent-device-id', orientation: 'portrait' }],
      });
      assertEqual(unknownDev.status, 422, 'Expected 422 for unknown deviceId');
    },
  },
  {
    id: 'T2-F3-05',
    tier: 2,
    feature: 'F3',
    title: '[M1] Per-device orientation rotates foldable foldConfig.axis when aspect flips',
    tags: ['M1'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      const res = await apiRequest(session, 'POST', '/api/capture', {
        url: ctx.fixtures.url('/'),
        allowLocalhost: true,
        targets: [{ deviceId: 'iphone-fold-unfolded', orientation: 'portrait' }],
        deviceOrientations: { 'iphone-fold-unfolded': 'landscape' },
        mode: 'viewport',
        format: 'png',
        showFoldCrease: true,
      });
      assertEqual(res.status, 201, 'Expected 201 for deviceOrientations capture');
      const cap = ((res.json?.captures ?? []) as Array<{ orientation: string; outputWidth: number; outputHeight: number }>)[0]!;
      assertEqual(cap.orientation, 'landscape', 'Capture record must honor deviceOrientations landscape override');
      assert(cap.outputWidth > cap.outputHeight, `Expected landscape width > height, got ${cap.outputWidth}x${cap.outputHeight}`);
    },
  },

  // =========================================================================
  // F4 Capture Engine Boundaries (6 tests)
  // =========================================================================
  {
    id: 'T2-F4-01',
    tier: 2,
    feature: 'F4',
    title: '[M1] Full-page capture of /tall (>20,000px) with framed=true or webp produces non-zero valid file',
    tags: ['M1'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      const pngRes = await apiRequest(session, 'POST', '/api/capture', {
        url: ctx.fixtures.url('/tall'),
        allowLocalhost: true,
        targets: [{ deviceId: 'iphone-se', orientation: 'portrait', dpr: 2 }],
        mode: 'fullpage',
        format: 'png',
        framed: true,
      });
      assertEqual(pngRes.status, 201, 'Expected 201 for tall framed PNG capture');
      const pngCap = ((pngRes.json?.captures ?? []) as Array<{ id: string; fileSize: number }>)[0]!;
      assert(pngCap.fileSize > 1024, `Expected non-zero tall framed PNG >1KB, got ${pngCap.fileSize}`);
      const pngFile = await apiRequest(session, 'GET', `/api/captures/${pngCap.id}/file`);
      assert(parsePngDimensions(pngFile.buffer) !== null, 'Tall framed output must be valid PNG');

      const webpRes = await apiRequest(session, 'POST', '/api/capture', {
        url: ctx.fixtures.url('/tall'),
        allowLocalhost: true,
        targets: [{ deviceId: 'iphone-se', orientation: 'portrait', dpr: 2 }],
        mode: 'fullpage',
        format: 'webp',
        framed: false,
      });
      assertEqual(webpRes.status, 201, 'Expected 201 for tall WebP capture');
      const webpCap = ((webpRes.json?.captures ?? []) as Array<{ id: string; fileSize: number }>)[0]!;
      assert(webpCap.fileSize > 1024, `Expected non-zero tall WebP >1KB, got ${webpCap.fileSize}`);
      const webpFile = await apiRequest(session, 'GET', `/api/captures/${webpCap.id}/file`);
      assert(isWebpMagic(webpFile.buffer), 'Tall WebP output must have valid RIFF/WEBP magic bytes');
    },
  },
  {
    id: 'T2-F4-02',
    tier: 2,
    feature: 'F4',
    title: '[M1] Framed capture on /special-chars renders cleanly without Canvas2D HTML entity escaping',
    tags: ['M1'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      const res = await apiRequest(session, 'POST', '/api/capture', {
        url: ctx.fixtures.url("/special-chars?a=1&b='test'"),
        allowLocalhost: true,
        targets: [{ deviceId: 'desktop-fhd', orientation: 'landscape', dpr: 1 }],
        mode: 'viewport',
        format: 'png',
        framed: true,
      });
      assertEqual(res.status, 201, 'Expected 201 for special-chars framed capture');
      const cap = ((res.json?.captures ?? []) as Array<{ id: string; pageTitle: string }>)[0]!;
      assert(cap.pageTitle.includes('&') && !cap.pageTitle.includes('&amp;'), `Unexpected escaped pageTitle: ${cap.pageTitle}`);
      const fileRes = await apiRequest(session, 'GET', `/api/captures/${cap.id}/file`);
      assert(parsePngDimensions(fileRes.buffer) !== null, 'Expected valid framed PNG');
    },
  },
  {
    id: 'T2-F4-03',
    tier: 2,
    feature: 'F4',
    title: '[M1] Selector capture with padding on scrolled below-the-fold element captures accurately',
    tags: ['M1'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      const inspectRes = await apiRequest(session, 'POST', '/api/inspect', {
        url: ctx.fixtures.url('/nested-dom'),
        allowLocalhost: true,
        deviceId: 'desktop-fhd',
        orientation: 'landscape',
      });
      assertEqual(inspectRes.status, 200, 'Expected 200 inspecting /nested-dom');
      const elements = (inspectRes.json?.elements ?? []) as Array<{ selector: string; y: number }>;
      const deepEl = elements.find((e) => e.y > 1000);
      assert(deepEl !== undefined, 'Expected below-the-fold element (y > 1000) in /nested-dom');

      const capRes = await apiRequest(session, 'POST', '/api/capture', {
        url: ctx.fixtures.url('/nested-dom'),
        allowLocalhost: true,
        targets: [{ deviceId: 'desktop-fhd', orientation: 'landscape', dpr: 1 }],
        mode: 'selector',
        selector: deepEl.selector,
        selectorPadding: 24,
      });
      assertEqual(capRes.status, 201, 'Expected 201 capturing below-the-fold selector with padding');
      const cap = ((capRes.json?.captures ?? []) as Array<{ id: string; outputHeight: number }>)[0]!;
      assert(cap.outputHeight > 80, 'Captured padded below-the-fold element must have full height');
      const fileRes = await apiRequest(session, 'GET', `/api/captures/${cap.id}/file`);
      assert(parsePngDimensions(fileRes.buffer) !== null, 'Expected valid PNG output');
    },
  },
  {
    id: 'T2-F4-04',
    tier: 2,
    feature: 'F4',
    title: 'Capture with nonexistent CSS selector returns 422 and displays UI error banner',
    tags: ['baseline'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      const apiRes = await apiRequest(session, 'POST', '/api/capture', {
        url: ctx.fixtures.url('/'),
        allowLocalhost: true,
        targets: [{ deviceId: 'iphone-se', orientation: 'portrait' }],
        mode: 'selector',
        selector: '#does-not-exist-xyz',
      });
      assertEqual(apiRes.status, 422, 'Missing CSS selector must return 422');

      const ui = await openUnlockedPage(ctx);
      try {
        await selectOnlyDevices(ui.page, ['iPhone SE']);
        await fillTargetUrl(ui.page, ctx.fixtures.url('/'));
        await ensureLocalhostToggle(ui.page, true);
        await ui.page.getByRole('button', { name: 'CSS Part' }).click();
        await ui.page.locator('input[placeholder*="header, #pricing"]').fill('#does-not-exist-xyz');
        await clickStudioCapture(ui.page);
        await waitForCaptureComplete(ui.page);
        await ui.page.locator('[role="alert"]').waitFor({ state: 'visible' });
        assertEqual(ui.pageErrors.length, 0, 'Missing selector must not trigger uncaught pageErrors');
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T2-F4-05',
    tier: 2,
    feature: 'F4',
    title: 'Extreme pixel-area target (4K UHD @4x) clamps effectiveDpr cleanly without OOM',
    tags: ['baseline'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      const res = await apiRequest(session, 'POST', '/api/capture', {
        url: ctx.fixtures.url('/'),
        allowLocalhost: true,
        targets: [{ deviceId: 'desktop-4k-uhd', orientation: 'landscape', dpr: 4 }],
        mode: 'viewport',
        format: 'png',
      });
      assertEqual(res.status, 201, 'Expected 201 with clamped DPR');
      const cap = ((res.json?.captures ?? []) as Array<{ dpr: number; outputWidth: number }>)[0]!;
      assert(cap.dpr < 4, `Expected effectiveDpr to be clamped below 4, got ${cap.dpr}`);
      assert(cap.outputWidth > 0, 'Expected valid clamped outputWidth');
    },
  },
  {
    id: 'T2-F4-06',
    tier: 2,
    feature: 'F4',
    title: 'Capture rate limiter returns 429 RATE_LIMITED after exceeding 30 requests/min',
    tags: ['baseline'],
    async run(ctx) {
      await withIsolatedServer(ctx.projectRoot, ctx.forbiddenPorts, async (srv) => {
        const { session } = await apiUnlock(srv.baseUrl, srv.unlockToken);
        assert(session !== null, 'Expected API unlock');
        let limited = false;
        let retryAfter = '';
        for (let i = 0; i < 32; i += 1) {
          const res = await apiRequest(session, 'POST', '/api/capture', {});
          if (res.status === 429) {
            limited = true;
            retryAfter = res.headers.get('retry-after') ?? '';
            assertEqual(extractErrorCode(res.json), 'RATE_LIMITED', 'Expected RATE_LIMITED code');
            break;
          }
        }
        assert(limited, 'Expected 429 after exceeding 30 capture requests/min');
        assert(Number(retryAfter) >= 1, 'Expected Retry-After header on 429');
      });
    },
  },

  // =========================================================================
  // F5 Region Picker Boundaries (5 tests)
  // =========================================================================
  {
    id: 'T2-F5-01',
    tier: 2,
    feature: 'F5',
    title: '[M1] Deeply nested DOM sections (>5 levels without IDs) receive distinct unique selectors',
    tags: ['M1'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      const res = await apiRequest(session, 'POST', '/api/inspect', {
        url: ctx.fixtures.url('/nested-dom'),
        allowLocalhost: true,
        deviceId: 'desktop-fhd',
        orientation: 'landscape',
      });
      assertEqual(res.status, 200, 'Expected 200 inspecting /nested-dom');
      const elements = (res.json?.elements ?? []) as Array<{ selector: string; tag: string }>;
      const sectionSelectors = elements.filter((e) => e.tag.toLowerCase() === 'section').map((e) => e.selector);
      assert(sectionSelectors.length >= 2, `Expected >=2 nested <section> elements, got ${sectionSelectors.length}`);
      const uniqueSet = new Set(sectionSelectors);
      assertEqual(uniqueSet.size, sectionSelectors.length, `Selectors must be unique, got: ${sectionSelectors.join(', ')}`);
    },
  },
  {
    id: 'T2-F5-02',
    tier: 2,
    feature: 'F5',
    title: 'Load Page into Region Picker on blocked SSRF/localhost URL shows role=alert error',
    tags: ['baseline'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await ensureLocalhostToggle(ui.page, false);
        await fillTargetUrl(ui.page, ctx.fixtures.url('/'));
        await selectTab(ui.page, 'Region');
        await ui.page.getByRole('button', { name: /Load Page into Region Picker/i }).click();
        const alert = ui.page.locator('[role="alert"]').first();
        await alert.waitFor({ state: 'visible' });
        assert((await alert.innerText()).length > 5, 'Expected clear error text in Region Picker alert');
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T2-F5-03',
    tier: 2,
    feature: 'F5',
    title: '[M2] Region Picker inspection state persists across tab switch and resets on URL change',
    tags: ['M2'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await fillTargetUrl(ui.page, ctx.fixtures.url('/'));
        await ensureLocalhostToggle(ui.page, true);
        await selectTab(ui.page, 'Region');
        await ui.page.getByRole('button', { name: /Load Page into Region Picker/i }).click();
        await ui.page.locator('img[alt^="Inspection preview"]').waitFor({ state: 'visible', timeout: 30_000 });

        await selectTab(ui.page, 'Studio');
        await selectTab(ui.page, 'Region');
        await ui.page.locator('img[alt^="Inspection preview"]').waitFor({ state: 'visible', timeout: 3_000 });

        await fillTargetUrl(ui.page, ctx.fixtures.url('/spa'));
        await ui.page.locator('img[alt^="Inspection preview"]').waitFor({ state: 'detached', timeout: 3_000 });
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T2-F5-04',
    tier: 2,
    feature: 'F5',
    title: '[M2] DOM Snap overlays are keyboard accessible (button or tabIndex>=0) without div-only traps',
    tags: ['M2'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await fillTargetUrl(ui.page, ctx.fixtures.url('/'));
        await ensureLocalhostToggle(ui.page, true);
        await selectTab(ui.page, 'Region');
        await ui.page.getByRole('button', { name: /Load Page into Region Picker/i }).click();
        await ui.page.locator('img[alt^="Inspection preview"]').waitFor({ state: 'visible', timeout: 30_000 });
        await ui.page.locator('text=/Detected Sections/i').waitFor({ state: 'visible', timeout: 5_000 });

        const overlayAudit = await ui.page.evaluate(() => {
          const previewImg = document.querySelector('img[alt^="Inspection preview"]');
          const stage = previewImg?.parentElement ?? null;
          if (!stage) {
            return { stageFound: false, focusableCount: 0, nonFocusableOverlayDivs: 0 };
          }
          const focusableCount = stage.querySelectorAll('button, [tabindex]:not([tabindex="-1"])').length;
          const nonFocusableOverlayDivs = Array.from(
            stage.querySelectorAll('div[style*="left:"], div[style*="top:"], div[role="button"]'),
          ).filter((el) => {
            const tabIdx = el.getAttribute('tabindex');
            const isSelfFocusable = tabIdx !== null && tabIdx !== '-1';
            const containsFocusable = el.querySelector('button, [tabindex]:not([tabindex="-1"])') !== null;
            return !isSelfFocusable && !containsFocusable;
          }).length;
          return { stageFound: true, focusableCount, nonFocusableOverlayDivs };
        });
        assert(overlayAudit.stageFound, 'Expected Region Picker inspection stage container around preview image');
        assert(
          overlayAudit.focusableCount >= 1,
          `Expected >= 1 interactive/focusable DOM Snap overlay in inspection stage, got ${overlayAudit.focusableCount}`,
        );
        assertEqual(
          overlayAudit.nonFocusableOverlayDivs,
          0,
          'All DOM Snap canvas overlays must be keyboard focusable without div-only traps',
        );
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T2-F5-05',
    tier: 2,
    feature: 'F5',
    title: 'Clip rectangle smaller than 10px is rejected (400) via API and clamped >=10px in UI',
    tags: ['baseline'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      const res = await apiRequest(session, 'POST', '/api/capture', {
        url: ctx.fixtures.url('/'),
        allowLocalhost: true,
        targets: [{ deviceId: 'iphone-se', orientation: 'portrait' }],
        mode: 'clip',
        clip: { x: 0, y: 0, width: 5, height: 5 },
      });
      assertEqual(res.status, 400, 'Expected 400 for clip rect smaller than 10x10');

      const ui = await openUnlockedPage(ctx);
      try {
        await fillTargetUrl(ui.page, ctx.fixtures.url('/'));
        await ensureLocalhostToggle(ui.page, true);
        await selectTab(ui.page, 'Region');
        await ui.page.getByRole('button', { name: /Load Page into Region Picker/i }).click();
        const img = ui.page.locator('img[alt^="Inspection preview"]');
        await img.waitFor({ state: 'visible', timeout: 30_000 });
        await ui.page.getByRole('button', { name: /Free Crop/i }).click();
        const box = await img.boundingBox();
        assert(box !== null, 'Expected preview box');
        await ui.page.mouse.move(box.x + 15, box.y + 15);
        await ui.page.mouse.down();
        await ui.page.mouse.move(box.x + 17, box.y + 17);
        await ui.page.mouse.up();
        const readout = await ui.page.locator('text=/W: \\d+px/').innerText();
        const w = Number((/W:\s*(\d+)px/.exec(readout) ?? [])[1] ?? 0);
        assert(w >= 10, `UI Free Crop width must clamp >= 10px, got ${w}`);
      } finally {
        await ui.dispose();
      }
    },
  },

  // =========================================================================
  // F6 Site Crawler Boundaries (5 tests)
  // =========================================================================
  {
    id: 'T2-F6-01',
    tier: 2,
    feature: 'F6',
    title: 'Crawler enforces maxPages boundaries (1..15) and rejects 0 or 16 with 400',
    tags: ['baseline'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      const bad0 = await apiRequest(session, 'POST', '/api/crawl', {
        url: ctx.fixtures.url('/crawl/'),
        allowLocalhost: true,
        maxPages: 0,
        maxDepth: 1,
      });
      assertEqual(bad0.status, 400, 'maxPages=0 must return 400');

      const bad16 = await apiRequest(session, 'POST', '/api/crawl', {
        url: ctx.fixtures.url('/crawl/'),
        allowLocalhost: true,
        maxPages: 16,
        maxDepth: 1,
      });
      assertEqual(bad16.status, 400, 'maxPages=16 must return 400');

      const one = await apiRequest(session, 'POST', '/api/crawl', {
        url: ctx.fixtures.url('/crawl/'),
        allowLocalhost: true,
        maxPages: 1,
        maxDepth: 2,
      });
      assertEqual(one.status, 200, 'maxPages=1 must succeed');
      assertEqual(((one.json?.pages ?? []) as unknown[]).length, 1, 'maxPages=1 must return exactly 1 page');
    },
  },
  {
    id: 'T2-F6-02',
    tier: 2,
    feature: 'F6',
    title: '[M1] Crawler waits for /spa hydration and canonicalizes #fragment links without duplicates',
    tags: ['M1'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      const spaRes = await apiRequest(session, 'POST', '/api/crawl', {
        url: ctx.fixtures.url('/spa'),
        allowLocalhost: true,
        maxPages: 8,
        maxDepth: 1,
      });
      assertEqual(spaRes.status, 200, 'Expected 200 crawling /spa');
      const spaPages = (spaRes.json?.pages ?? []) as Array<{ url: string }>;
      assert(spaPages.some((p) => p.url.includes('/spa/subroute')), 'Crawler must discover hydrated /spa/subroute link');

      const docsRes = await apiRequest(session, 'POST', '/api/crawl', {
        url: ctx.fixtures.url('/crawl/'),
        allowLocalhost: true,
        maxPages: 10,
        maxDepth: 2,
      });
      assertEqual(docsRes.status, 200, 'Expected 200 crawling /crawl/');
      const urls = ((docsRes.json?.pages ?? []) as Array<{ url: string }>).map((p) => p.url);
      assert(!urls.some((u) => u.includes('#')), `Fragment links must be canonicalized, got: ${urls.join(', ')}`);
      const uniqueUrls = new Set(urls);
      assertEqual(uniqueUrls.size, urls.length, 'Canonicalized crawl list must contain no duplicates');
    },
  },
  {
    id: 'T2-F6-03',
    tier: 2,
    feature: 'F6',
    title: 'Crawler blocks SSRF root URLs (169.254.169.254 and localhost with gate OFF) and logs CRAWL_URL_BLOCKED',
    tags: ['baseline'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      const imds = await apiRequest(session, 'POST', '/api/crawl', {
        url: 'http://169.254.169.254/latest/meta-data/',
        allowLocalhost: true,
      });
      assertEqual(imds.status, 400, 'IMDS crawl must return 400');

      const localOff = await apiRequest(session, 'POST', '/api/crawl', {
        url: ctx.fixtures.url('/crawl/'),
        allowLocalhost: false,
      });
      assertEqual(localOff.status, 400, 'Loopback crawl with allowLocalhost=false must return 400');

      const posture = await apiRequest(session, 'GET', '/api/security/posture');
      const events = (posture.json?.events ?? []) as Array<{ eventType: string }>;
      assert(events.some((e) => e.eventType === 'CRAWL_URL_BLOCKED'), 'Expected CRAWL_URL_BLOCKED audit log');
    },
  },
  {
    id: 'T2-F6-04',
    tier: 2,
    feature: 'F6',
    title: '[M2] Discovered crawler pages persist across tab switches and reset on URL change',
    tags: ['M2'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await fillTargetUrl(ui.page, ctx.fixtures.url('/crawl/'));
        await ensureLocalhostToggle(ui.page, true);
        await selectTab(ui.page, 'Full Site');
        await ui.page.getByRole('button', { name: /Discover Site Routes/i }).click();
        await ui.page.locator('text=/Discovered Pages \\(3\\)/i').waitFor({ state: 'visible', timeout: 30_000 });

        await selectTab(ui.page, 'Studio');
        await selectTab(ui.page, 'Full Site');
        await ui.page.locator('text=/Discovered Pages \\(3\\)/i').waitFor({ state: 'visible', timeout: 3_000 });

        await fillTargetUrl(ui.page, ctx.fixtures.url('/'));
        await ui.page.locator('text=/Discovered Pages \\(0\\)/i').waitFor({ state: 'visible', timeout: 3_000 });
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T2-F6-05',
    tier: 2,
    feature: 'F6',
    title: '[M1][M2] Cancelling an in-progress batch capture job stops remaining steps and keeps UI responsive',
    tags: ['M1', 'M2'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await ui.page.getByRole('button', { name: /Foldables Suite \(5\)/i }).click();
        await fillTargetUrl(ui.page, ctx.fixtures.url('/crawl/'));
        await ensureLocalhostToggle(ui.page, true);
        await selectTab(ui.page, 'Full Site');
        await ui.page.getByRole('button', { name: /Discover Site Routes/i }).click();
        await ui.page.locator('text=/Discovered Pages \\(3\\)/i').waitFor({ state: 'visible', timeout: 30_000 });

        await ui.page.getByRole('button', { name: /Batch Capture/i }).click();
        const cancelBtn = ui.page.getByRole('button', { name: /Cancel/i }).first();
        await cancelBtn.waitFor({ state: 'visible', timeout: 6_000 });
        await cancelBtn.click();
        await ui.page.locator('text=/cancelled|stopped/i').first().waitFor({ state: 'visible', timeout: 6_000 });
        assertEqual(ui.pageErrors.length, 0, 'Cancelling batch job must not throw pageErrors');
      } finally {
        await ui.dispose();
      }
    },
  },

  // =========================================================================
  // F7 Gallery & Export Boundaries (5 tests)
  // =========================================================================
  {
    id: 'T2-F7-01',
    tier: 2,
    feature: 'F7',
    title: 'Path traversal and malformed UUIDs on /api/captures/:id/file and DELETE return 400 or 404',
    tags: ['baseline'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      const traversal = await apiRequest(session, 'GET', '/api/captures/..%2F..%2Fpackage.json/file');
      assertEqual(traversal.status, 400, 'Malformed/traversal UUID must return 400');

      const badDel = await apiRequest(session, 'DELETE', '/api/captures/not-a-uuid');
      assertEqual(badDel.status, 400, 'Malformed UUID on DELETE must return 400');

      const missingUuid = '00000000-0000-4000-8000-000000000000';
      const notFound = await apiRequest(session, 'GET', `/api/captures/${missingUuid}/file`);
      assertEqual(notFound.status, 404, 'Valid but nonexistent UUID must return 404');
    },
  },
  {
    id: 'T2-F7-02',
    tier: 2,
    feature: 'F7',
    title: 'POST /api/captures/export-zip rejects empty or >60 captureIds (400) and nonexistent UUID (404)',
    tags: ['baseline'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      const emptyRes = await apiRequest(session, 'POST', '/api/captures/export-zip', { captureIds: [] });
      assertEqual(emptyRes.status, 400, 'Empty captureIds must return 400');

      const sixtyOne = Array.from({ length: 61 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
      const overRes = await apiRequest(session, 'POST', '/api/captures/export-zip', { captureIds: sixtyOne });
      assertEqual(overRes.status, 400, '>60 captureIds must return 400');

      const missingRes = await apiRequest(session, 'POST', '/api/captures/export-zip', {
        captureIds: ['00000000-0000-4000-8000-000000000000'],
      });
      assertEqual(missingRes.status, 404, 'Nonexistent UUID export must return 404');
    },
  },
  {
    id: 'T2-F7-03',
    tier: 2,
    feature: 'F7',
    title: '[M2] Gallery distinguishes empty state from zero-filter state when captures exist',
    tags: ['M2'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      await apiRequest(session, 'POST', '/api/capture', {
        url: ctx.fixtures.url('/'),
        allowLocalhost: true,
        targets: [{ deviceId: 'iphone-se', orientation: 'portrait' }],
      });

      const ui = await openUnlockedPage(ctx);
      try {
        await selectTab(ui.page, 'Gallery');
        await ui.page.locator('input[placeholder*="Filter by URL"]').fill('nonexistent-query-zzz-999');
        const body = await ui.page.locator('body').innerText();
        assert(!/No Captures Stored Yet/i.test(body), 'Zero-filter state must NOT show empty-gallery message');
        assert(/No matching|No results|Clear filter/i.test(body), 'Expected distinct zero-filter state with clear action');
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T2-F7-04',
    tier: 2,
    feature: 'F7',
    title: '[M2] Delete capture opens confirmation dialog, Cancel preserves item, Escape closes modals',
    tags: ['M2'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      await apiRequest(session, 'POST', '/api/capture', {
        url: ctx.fixtures.url('/?dialog_test=1'),
        allowLocalhost: true,
        targets: [{ deviceId: 'iphone-se', orientation: 'portrait' }],
      });

      const ui = await openUnlockedPage(ctx);
      try {
        await selectTab(ui.page, 'Gallery');
        await ui.page.locator('input[placeholder*="Filter by URL"]').fill('dialog_test=1');
        const card = ui.page.locator('article.gallery-card').first();
        await card.waitFor({ state: 'visible' });

        await card.locator('button[title="Delete capture"], button[aria-label*="Delete" i]').first().click();
        const confirmedShown = await confirmIfDialogAppears(ui.page, 'cancel');
        assert(confirmedShown, 'Clicking Delete must open a confirmation dialog');
        assertEqual(await card.isVisible(), true, 'Cancelling delete must preserve capture card');

        // Open lightbox and dismiss via Escape
        await card.locator('img').first().click();
        const lightbox = ui.page.getByRole('dialog');
        await lightbox.waitFor({ state: 'visible' });
        await ui.page.keyboard.press('Escape');
        await lightbox.waitFor({ state: 'detached' });
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T2-F7-05',
    tier: 2,
    feature: 'F7',
    title: '[M1] GET /api/captures?limit=2&offset=2 returns paginated slice plus total, limit, offset',
    tags: ['M1'],
    async run(ctx) {
      const session = await createUnlockedSession(ctx);
      await apiRequest(session, 'POST', '/api/capture', {
        url: ctx.fixtures.url('/'),
        allowLocalhost: true,
        targets: [
          { deviceId: 'iphone-se', orientation: 'portrait' },
          { deviceId: 'iphone-16', orientation: 'portrait' },
          { deviceId: 'iphone-fold-cover', orientation: 'portrait' },
          { deviceId: 'desktop-fhd', orientation: 'landscape' },
        ],
      });

      const pageRes = await apiRequest(session, 'GET', '/api/captures?limit=2&offset=2');
      assertEqual(pageRes.status, 200, 'Expected 200 from paginated GET /api/captures');
      const captures = (pageRes.json?.captures ?? []) as unknown[];
      assertEqual(captures.length, 2, 'Expected 2 paginated records');
      assertEqual(pageRes.json?.limit, 2, 'Expected limit=2 in response');
      assertEqual(pageRes.json?.offset, 2, 'Expected offset=2 in response');
      assert(typeof pageRes.json?.total === 'number' && pageRes.json.total >= 4, 'Expected accurate total >= 4');
    },
  },

  // =========================================================================
  // F8 Security Center Boundaries (4 tests)
  // =========================================================================
  {
    id: 'T2-F8-01',
    tier: 2,
    feature: 'F8',
    title: 'Old unlock token is invalidated immediately after Rotate Session Secret',
    tags: ['baseline'],
    async run(ctx) {
      await withIsolatedServer(ctx.projectRoot, ctx.forbiddenPorts, async (srv) => {
        const oldToken = srv.unlockToken;
        const { session } = await apiUnlock(srv.baseUrl, oldToken);
        assert(session !== null, 'Initial unlock must succeed');

        const rotRes = await apiRequest(session, 'POST', '/api/auth/rotate', {});
        assertEqual(rotRes.status, 200, 'Rotation must succeed');
        const newToken = String(rotRes.json?.newUnlockToken ?? '');
        assert(newToken.length >= 32 && newToken !== oldToken, 'Expected distinct new unlock token');

        const oldAttempt = await apiUnlock(srv.baseUrl, oldToken);
        assertEqual(oldAttempt.response.status, 401, 'Old unlock token must return 401 after rotation');

        const newAttempt = await apiUnlock(srv.baseUrl, newToken);
        assertEqual(newAttempt.response.status, 200, 'New unlock token must succeed');
      });
    },
  },
  {
    id: 'T2-F8-02',
    tier: 2,
    feature: 'F8',
    title: '[M2] Purge All Local Captures opens confirmation dialog and Cancel preserves captures',
    tags: ['M2'],
    async run(ctx) {
      await withIsolatedServer(ctx.projectRoot, ctx.forbiddenPorts, async (srv) => {
        const { session } = await apiUnlock(srv.baseUrl, srv.unlockToken);
        assert(session !== null, 'Expected API unlock');
        await apiRequest(session, 'POST', '/api/capture', {
          url: ctx.fixtures.url('/'),
          allowLocalhost: true,
          targets: [{ deviceId: 'iphone-se', orientation: 'portrait' }],
        });

        const ui = await openPageContext(ctx.browser, srv.baseUrl);
        try {
          await unlockViaUI(ui.page, srv.unlockToken);
          await selectTab(ui.page, 'Security');
          await ui.page.getByRole('button', { name: /Purge All Local Captures/i }).click();
          const dialogShown = await confirmIfDialogAppears(ui.page, 'cancel');
          assert(dialogShown, 'Purge button must open confirmation dialog');
          const after = await apiRequest(session, 'GET', '/api/captures');
          assertEqual(((after.json?.captures ?? []) as unknown[]).length, 1, 'Cancelling purge must preserve captures');
        } finally {
          await ui.dispose();
        }
      });
    },
  },
  {
    id: 'T2-F8-03',
    tier: 2,
    feature: 'F8',
    title: '[M1] Purging >200 captures removes ALL capture files from disk with zero orphans',
    tags: ['M1'],
    async run(ctx) {
      await withIsolatedServer(ctx.projectRoot, ctx.forbiddenPorts, async (srv) => {
        const { session } = await apiUnlock(srv.baseUrl, srv.unlockToken);
        assert(session !== null, 'Expected API unlock');
        const batchTargets = Array.from({ length: 16 }, () => ({
          deviceId: 'mobile-small-320',
          orientation: 'portrait' as const,
          dpr: 1,
        }));
        // 13 batches * 16 = 208 captures (>200 pagination limit)
        for (let b = 0; b < 13; b += 1) {
          const capRes = await apiRequest(session, 'POST', '/api/capture', {
            url: ctx.fixtures.url('/crawl/about'),
            allowLocalhost: true,
            targets: batchTargets,
            mode: 'viewport',
            format: 'png',
            waitMs: 0,
            blockTrackers: false,
          });
          assertEqual(capRes.status, 201, `Batch ${b + 1}/13 must succeed`);
        }

        const beforeFiles = fs.readdirSync(srv.capturesDir);
        assert(beforeFiles.length >= 208, `Expected >=208 files on disk before purge, got ${beforeFiles.length}`);

        const purgeRes = await apiRequest(session, 'DELETE', '/api/captures');
        assertEqual(purgeRes.status, 200, 'Purge must return 200');
        assert((purgeRes.json?.deletedCount as number) >= 208, 'deletedCount must include all >200 captures');

        const afterFiles = fs.readdirSync(srv.capturesDir);
        assertEqual(afterFiles.length, 0, `Expected 0 orphaned files after purge, found ${afterFiles.length}`);
      });
    },
  },
  {
    id: 'T2-F8-04',
    tier: 2,
    feature: 'F8',
    title: '[M2] Purge and Rotate errors surface visible feedback without unhandled promise rejections',
    tags: ['M2'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await selectTab(ui.page, 'Security');
        await ui.page.locator('text=Loopback Isolation').waitFor({ state: 'visible' });
        await ui.context.clearCookies();
        await ui.page.getByRole('button', { name: /Rotate Session Secret/i }).click();
        await confirmIfDialogAppears(ui.page, 'confirm');
        // Either inline error alert/message OR automatic return to UnlockScreen (M2) is acceptable, with 0 unhandled rejections
        await ui.page
          .locator('[role="alert"], #session-token-input')
          .first()
          .waitFor({ state: 'visible', timeout: 3_500 });
        assertEqual(ui.pageErrors.length, 0, `Unhandled rejection/pageError on rotate error: ${ui.pageErrors.join('; ')}`);
      } finally {
        await ui.dispose();
      }
    },
  },

  // =========================================================================
  // F9 UX, Accessibility & Responsive Viewport Boundaries (5 tests)
  // =========================================================================
  {
    id: 'T2-F9-01',
    tier: 2,
    feature: 'F9',
    title: '[M2] Mobile viewport (375x812) renders all 5 tabs with role=tab, accessible names, and zero overflow',
    tags: ['M2'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx, { viewport: E2E_CONFIG.viewports.mobile });
      try {
        for (const tabName of ['Studio', 'Region', 'Full Site', 'Gallery', 'Security'] as const) {
          const tab = ui.page.getByRole('tab', { name: new RegExp(tabName, 'i') }).first();
          await tab.waitFor({ state: 'visible', timeout: 3_000 });
          await tab.click();
          await assertNoHorizontalOverflow(ui.page, `Mobile 375px (${tabName})`);
        }
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T2-F9-02',
    tier: 2,
    feature: 'F9',
    title: '[M2] Tablet (768x1024) and Desktop (1440x900) render cleanly with zero horizontal overflow',
    tags: ['M2'],
    async run(ctx) {
      for (const [label, vp] of [
        ['Tablet 768', E2E_CONFIG.viewports.tablet],
        ['Desktop 1440', E2E_CONFIG.viewports.desktop],
      ] as const) {
        const ui = await openUnlockedPage(ctx, { viewport: vp });
        try {
          for (const tabName of ['Studio', 'Region', 'Full Site', 'Gallery', 'Security'] as const) {
            await selectTab(ui.page, tabName);
            await assertNoHorizontalOverflow(ui.page, `${label} (${tabName})`);
          }
        } finally {
          await ui.dispose();
        }
      }
    },
  },
  {
    id: 'T2-F9-03',
    tier: 2,
    feature: 'F9',
    title: '[M2] Custom Screen modal dismisses cleanly on Escape key',
    tags: ['M2'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        await ui.page.getByRole('button', { name: 'Custom Screen', exact: true }).click();
        const modal = ui.page.getByRole('dialog');
        await modal.waitFor({ state: 'visible' });
        await ui.page.keyboard.press('Escape');
        await modal.waitFor({ state: 'detached', timeout: 3_000 });
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T2-F9-04',
    tier: 2,
    feature: 'F9',
    title: '[M2] Zero nested interactive controls and all form inputs/selects have accessible labels',
    tags: ['M2'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        for (const tabName of ['Studio', 'Region', 'Full Site', 'Gallery', 'Security'] as const) {
          await selectTab(ui.page, tabName);
          const violations = await ui.page.evaluate(() => {
            const nested = Array.from(document.querySelectorAll('button, [role="button"]')).filter((el) =>
              Boolean(el.querySelector('button, a[href], input, select')),
            );
            const unlabeled = Array.from(document.querySelectorAll('input, select')).filter((el) => {
              const input = el as HTMLInputElement | HTMLSelectElement;
              if (input.type === 'hidden') return false;
              const id = input.id;
              const hasLabelFor = Boolean(id && document.querySelector(`label[for="${CSS.escape(id)}"]`));
              const wrappedByLabel = Boolean(input.closest('label'));
              const hasAria = Boolean(input.getAttribute('aria-label') || input.getAttribute('aria-labelledby'));
              return !(hasLabelFor || wrappedByLabel || hasAria);
            });
            return {
              nestedCount: nested.length,
              unlabeledCount: unlabeled.length,
            };
          });
          assertEqual(violations.nestedCount, 0, `${tabName}: found nested interactive controls`);
          assertEqual(violations.unlabeledCount, 0, `${tabName}: found unlabeled form inputs/selects`);
        }
      } finally {
        await ui.dispose();
      }
    },
  },
  {
    id: 'T2-F9-05',
    tier: 2,
    feature: 'F9',
    title: '[M2] Key text/status/accent tokens meet WCAG AA (>= 4.5:1 contrast) in both dark and light themes',
    tags: ['M2'],
    async run(ctx) {
      const ui = await openUnlockedPage(ctx);
      try {
        for (const theme of ['dark', 'light'] as const) {
          await ui.page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), theme);
          const pairs = await ui.page.evaluate(() => {
            const specs: Array<[string, string, string]> = [
              ['mutedOnSurface', '--text-muted', '--bg-surface'],
              ['mutedOnBase', '--text-muted', '--bg-base'],
              ['dangerOnSurface', '--status-danger', '--bg-surface'],
              ['accentInkOnAccent', '--accent-ink', '--accent'],
            ];
            const out: Record<string, { fg: string; bg: string }> = {};
            for (const [key, fgVar, bgVar] of specs) {
              const el = document.createElement('div');
              el.style.color = `var(${fgVar})`;
              el.style.backgroundColor = `var(${bgVar})`;
              document.body.appendChild(el);
              const cs = getComputedStyle(el);
              out[key] = { fg: cs.color, bg: cs.backgroundColor };
              el.remove();
            }
            return out;
          });

          for (const [name, pair] of Object.entries(pairs)) {
            const ratio = computeContrastRatio(pair.fg, pair.bg);
            assert(ratio !== null, `Could not parse colors for ${theme}.${name}`);
            assert(
              ratio >= E2E_CONFIG.wcagContrastMin,
              `WCAG AA failure in ${theme}.${name}: contrast ${ratio.toFixed(2)} < ${E2E_CONFIG.wcagContrastMin}`,
            );
          }
        }
      } finally {
        await ui.dispose();
      }
    },
  },
];
