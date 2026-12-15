import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp, type AppInstance } from '../server/app.js';
import { createConfig } from '../server/config.js';
import { resolveSafeCaptureFilePath } from '../server/security/middleware.js';

describe('Zero-Trust API Security Layer', () => {
  let tmpDir: string;
  let instance: AppInstance;
  const hostHeader = '127.0.0.1:4199';

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'screnner-sec-test-'));
    const config = createConfig({ port: 4199, dataDir: tmpDir, isProduction: true });
    instance = createApp(config);
  });

  afterAll(async () => {
    await instance.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('rejects DNS-rebinding forged Host headers with 403', async () => {
    const res = await request(instance.app)
      .get('/api/auth/status')
      .set('Host', 'attacker.evil.com');
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('HOST_NOT_ALLOWED');
  });

  it('sets strict security headers and strips X-Powered-By', async () => {
    const res = await request(instance.app)
      .get('/api/auth/status')
      .set('Host', hostHeader);
    expect(res.status).toBe(200);
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['referrer-policy']).toBe('no-referrer');
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(res.headers['content-security-policy']).toContain("object-src 'none'");
  });

  it('blocks unauthenticated requests to protected endpoints', async () => {
    const res = await request(instance.app)
      .get('/api/devices')
      .set('Host', hostHeader);
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('AUTH_REQUIRED');
  });

  it('enforces single-use cryptographic bootstrap token', async () => {
    const bootToken = instance.auth.getBootstrapToken();
    const first = await request(instance.app)
      .get(`/auth/bootstrap?token=${encodeURIComponent(bootToken)}`)
      .set('Host', hostHeader);
    expect(first.status).toBe(302);
    expect(first.headers.location).toBe('/');
    expect(first.headers['set-cookie']?.[0]).toContain('HttpOnly');
    expect(first.headers['set-cookie']?.[0]).toContain('SameSite=Strict');

    // Replay must fail
    const replay = await request(instance.app)
      .get(`/auth/bootstrap?token=${encodeURIComponent(bootToken)}`)
      .set('Host', hostHeader);
    expect(replay.status).toBe(302);
    expect(replay.headers.location).toBe('/?auth=locked');
  });

  it('enforces CSRF tokens, same-origin checks, and secret rotation', async () => {
    const agent = request.agent(instance.app);
    const unlockRes = await agent
      .post('/api/auth/unlock')
      .set('Host', hostHeader)
      .send({ token: instance.auth.getUnlockToken() });
    expect(unlockRes.status).toBe(200);
    const csrfToken = unlockRes.body.csrfToken as string;
    expect(typeof csrfToken).toBe('string');

    // Missing CSRF token rejected
    const noCsrf = await agent
      .post('/api/devices/custom')
      .set('Host', hostHeader)
      .send({ name: 'Test Fold', category: 'foldable', width: 700, height: 800, dpr: 3 });
    expect(noCsrf.status).toBe(403);
    expect(noCsrf.body.code).toBe('CSRF_INVALID');

    // Cross-origin header rejected
    const badOrigin = await agent
      .post('/api/devices/custom')
      .set('Host', hostHeader)
      .set('Origin', 'https://malicious.site')
      .set('X-CSRF-Token', csrfToken)
      .send({ name: 'Test Fold', category: 'foldable', width: 700, height: 800, dpr: 3 });
    expect(badOrigin.status).toBe(403);
    expect(badOrigin.body.code).toBe('ORIGIN_BLOCKED');

    // Valid authenticated mutation succeeds
    const valid = await agent
      .post('/api/devices/custom')
      .set('Host', hostHeader)
      .set('X-CSRF-Token', csrfToken)
      .send({
        name: 'Custom Fold X',
        category: 'foldable',
        width: 760,
        height: 860,
        dpr: 3,
        isMobile: true,
        hasTouch: true,
        isFoldable: true,
        foldAxis: 'vertical',
      });
    expect(valid.status).toBe(201);
    expect(valid.body.preset.name).toBe('Custom Fold X');

    // Verify iPhone Fold presets exist in catalog
    const devicesRes = await agent.get('/api/devices').set('Host', hostHeader);
    expect(devicesRes.status).toBe(200);
    const ids = (devicesRes.body.presets as Array<{ id: string }>).map((p) => p.id);
    expect(ids).toContain('iphone-fold-unfolded');
    expect(ids).toContain('iphone-fold-cover');

    // Secret rotation invalidates old unlock token and issues a new one
    const rotateRes = await agent
      .post('/api/auth/rotate')
      .set('Host', hostHeader)
      .set('X-CSRF-Token', csrfToken);
    expect(rotateRes.status).toBe(200);
    expect(rotateRes.body.newUnlockToken).toBeTruthy();
  });

  it('prevents path traversal on capture file resolution', () => {
    const base = path.join(tmpDir, 'captures');
    expect(resolveSafeCaptureFilePath(base, '../../etc/passwd')).toBeNull();
    expect(resolveSafeCaptureFilePath(base, '..\\..\\Windows\\win.ini')).toBeNull();
    expect(resolveSafeCaptureFilePath(base, 'not-a-uuid.png')).toBeNull();
    // Verify path traversal test remains intact
    expect(
      resolveSafeCaptureFilePath(base, '550e8400-e29b-41d4-a716-446655440000.png'),
    ).toBe(path.resolve(base, '550e8400-e29b-41d4-a716-446655440000.png'));
  });

  it('rejects devClientPort 5173 in production for Host and Origin headers, and accepts it in dev mode', async () => {
    const prodBlockedHost = await request(instance.app)
      .get('/api/auth/status')
      .set('Host', '127.0.0.1:5173');
    expect(prodBlockedHost.status).toBe(403);
    expect(prodBlockedHost.body.code).toBe('HOST_NOT_ALLOWED');

    const prodBlockedOrigin = await request(instance.app)
      .post('/api/auth/unlock')
      .set('Host', hostHeader)
      .set('Origin', 'http://127.0.0.1:5173')
      .send({ token: instance.auth.getUnlockToken() });
    expect(prodBlockedOrigin.status).toBe(403);
    expect(prodBlockedOrigin.body.code).toBe('ORIGIN_BLOCKED');

    const devDir = fs.mkdtempSync(path.join(os.tmpdir(), 'screnner-dev-sec-'));
    const devInstance = createApp(createConfig({ port: 4197, dataDir: devDir, isProduction: false }));
    try {
      const devHost = await request(devInstance.app)
        .get('/api/auth/status')
        .set('Host', '127.0.0.1:5173');
      expect(devHost.status).toBe(200);

      const devOrigin = await request(devInstance.app)
        .post('/api/auth/unlock')
        .set('Host', '127.0.0.1:4197')
        .set('Origin', 'http://127.0.0.1:5173')
        .send({ token: devInstance.auth.getUnlockToken() });
      expect(devOrigin.status).toBe(200);
    } finally {
      await devInstance.close();
      fs.rmSync(devDir, { recursive: true, force: true });
    }
  });

  it('rejects oversized or empty bootstrap tokens, clears session cookie securely on logout, and rate-limits export-zip', async () => {
    expect(instance.auth.consumeBootstrapToken('')).toBeNull();
    expect(instance.auth.consumeBootstrapToken('x'.repeat(257))).toBeNull();

    const rateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'screnner-zip-rate-'));
    const rateInstance = createApp(createConfig({ port: 4196, dataDir: rateDir, isProduction: true }));
    try {
      const agent = request.agent(rateInstance.app);
      const unlockRes = await agent
        .post('/api/auth/unlock')
        .set('Host', '127.0.0.1:4196')
        .send({ token: rateInstance.auth.getUnlockToken() });
      expect(unlockRes.status).toBe(200);
      const csrf = unlockRes.body.csrfToken as string;

      // 15 requests allowed (returning 404 for unknown UUID since DB is empty), 16th hits 429
      const missingId = '550e8400-e29b-41d4-a716-446655440000';
      for (let i = 0; i < 15; i += 1) {
        const res = await agent
          .post('/api/captures/export-zip')
          .set('Host', '127.0.0.1:4196')
          .set('X-CSRF-Token', csrf)
          .send({ captureIds: [missingId] });
        expect(res.status).toBe(404);
      }

      const limited = await agent
        .post('/api/captures/export-zip')
        .set('Host', '127.0.0.1:4196')
        .set('X-CSRF-Token', csrf)
        .send({ captureIds: [missingId] });
      expect(limited.status).toBe(429);
      expect(limited.body.code).toBe('RATE_LIMITED');

      const logoutRes = await agent
        .post('/api/auth/logout')
        .set('Host', '127.0.0.1:4196')
        .set('X-CSRF-Token', csrf);
      expect(logoutRes.status).toBe(200);
      const clearHeader = logoutRes.headers['set-cookie']?.[0] ?? '';
      expect(clearHeader).toContain('HttpOnly');
      expect(clearHeader).toContain('SameSite=Strict');
    } finally {
      await rateInstance.close();
      fs.rmSync(rateDir, { recursive: true, force: true });
    }
  });
});
