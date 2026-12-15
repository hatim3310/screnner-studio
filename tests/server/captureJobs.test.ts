import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CaptureJobState } from '../../shared/schemas.js';
import { createApp, type AppInstance } from '../../server/app.js';
import { createConfig } from '../../server/config.js';
import { CaptureCancelledError, type CaptureExecutionHooks } from '../../server/engine/captureEngine.js';
import { CaptureJobCapacityError, CaptureJobManager } from '../../server/engine/captureJobs.js';

async function pollJobUntilTerminal(
  agent: ReturnType<typeof request.agent>,
  hostHeader: string,
  jobId: string,
  timeoutMs = 20_000,
): Promise<CaptureJobState> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await agent.get(`/api/capture/jobs/${jobId}`).set('Host', hostHeader);
    expect(res.status).toBe(200);
    const body = res.body as CaptureJobState;
    if (body.status === 'completed' || body.status === 'failed' || body.status === 'cancelled') {
      return body;
    }
    await new Promise((r) => setTimeout(r, 75));
  }
  throw new Error(`Timed out waiting for capture job ${jobId} to reach a terminal state.`);
}

describe('CaptureJobManager & Async /api/capture/jobs Endpoints', () => {
  describe('CaptureJobManager Unit Lifecycle, TTL Pruning, and Capacity', () => {
    it('lazily expires terminal jobs past TTL, evicts oldest terminal jobs at capacity, and enforces active capacity', async () => {
      let nowMs = 1_000_000;
      let releaseGate: (() => void) | null = null;

      const manager = new CaptureJobManager(
        {
          executeCaptureJob: async (_req, _urls, hooks: CaptureExecutionHooks) => {
            hooks.onSlotAcquired?.();
            await new Promise<void>((resolve, reject) => {
              if (hooks.signal.aborted) {
                reject(new CaptureCancelledError());
                return;
              }
              const onAbort = () => reject(new CaptureCancelledError());
              hooks.signal.addEventListener('abort', onAbort, { once: true });
              releaseGate = () => {
                hooks.signal.removeEventListener('abort', onAbort);
                resolve();
              };
            });
          },
        },
        { maxJobs: 2, jobTtlMs: 5_000, now: () => nowMs },
      );

      const j1 = manager.startJob({
        url: 'https://example.com',
        allowLocalhost: false,
        targets: [{ deviceId: 'iphone-16' }],
        mode: 'viewport',
        format: 'png',
        quality: 95,
        orientation: 'portrait',
        colorScheme: 'light',
        reducedMotion: false,
        blockTrackers: true,
        framed: false,
        showFoldCrease: true,
        selectorPadding: 0,
        waitMs: 0,
        hideScrollbars: true,
      });
      expect(j1.totalSteps).toBe(1);

      // Defensive snapshot check
      const snap1 = manager.getJob(j1.jobId)!;
      snap1.results.push({} as never);
      expect(manager.getJob(j1.jobId)!.results).toHaveLength(0);

      // Finish j1
      releaseGate!();
      await new Promise((r) => setTimeout(r, 10));
      expect(manager.getJob(j1.jobId)!.status).toBe('completed');

      // Start j2 and j3 (at capacity 2, j1 is terminal so j3 evicts j1)
      const j2 = manager.startJob({
        url: 'https://example.com/2',
        allowLocalhost: false,
        targets: [{ deviceId: 'iphone-16' }],
        mode: 'viewport',
        format: 'png',
        quality: 95,
        orientation: 'portrait',
        colorScheme: 'light',
        reducedMotion: false,
        blockTrackers: true,
        framed: false,
        showFoldCrease: true,
        selectorPadding: 0,
        waitMs: 0,
        hideScrollbars: true,
      });

      const j3 = manager.startJob({
        url: 'https://example.com/3',
        allowLocalhost: false,
        targets: [{ deviceId: 'iphone-16' }],
        mode: 'viewport',
        format: 'png',
        quality: 95,
        orientation: 'portrait',
        colorScheme: 'light',
        reducedMotion: false,
        blockTrackers: true,
        framed: false,
        showFoldCrease: true,
        selectorPadding: 0,
        waitMs: 0,
        hideScrollbars: true,
      });
      expect(manager.getJob(j1.jobId)).toBeNull();
      expect(manager.jobCount()).toBe(2);

      // Both j2 and j3 are active -> starting j4 throws CaptureJobCapacityError
      expect(() =>
        manager.startJob({
          url: 'https://example.com/4',
          allowLocalhost: false,
          targets: [{ deviceId: 'iphone-16' }],
          mode: 'viewport',
          format: 'png',
          quality: 95,
          orientation: 'portrait',
          colorScheme: 'light',
          reducedMotion: false,
          blockTrackers: true,
          framed: false,
          showFoldCrease: true,
          selectorPadding: 0,
          waitMs: 0,
          hideScrollbars: true,
        }),
      ).toThrow(CaptureJobCapacityError);

      // Cancel j2 idempotently
      const c1 = manager.cancelJob(j2.jobId)!;
      expect(c1.status).toBe('cancelled');
      const c2 = manager.cancelJob(j2.jobId)!;
      expect(c2.status).toBe('cancelled');

      // Advance clock past TTL -> lazy prune removes j2
      nowMs += 6_000;
      expect(manager.getJob(j2.jobId)).toBeNull();
      expect(manager.getJob(j3.jobId)).not.toBeNull();

      await manager.shutdown();
      expect(manager.jobCount()).toBe(0);
    });
  });

  describe('Express API Security, Progress, Multi-URL, Cancellation & Rate Limiting', () => {
    let tmpDir: string;
    let instance: AppInstance;
    let fixtureServer: http.Server;
    let fixtureUrl: string;
    const hostHeader = '127.0.0.1:4297';

    beforeAll(async () => {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'screnner-jobs-e2e-'));
      const config = createConfig({
        port: 4297,
        dataDir: tmpDir,
        isProduction: true,
        maxConcurrentCaptures: 1,
      });
      instance = createApp(config);

      fixtureServer = http.createServer((req, res) => {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        if (req.url === '/pricing') {
          res.end('<html><head><title>Pricing</title></head><body><h1>Pricing</h1></body></html>');
          return;
        }
        res.end('<html><head><title>Home</title></head><body><h1 id="hero">Home</h1></body></html>');
      });

      await new Promise<void>((resolve) => {
        fixtureServer.listen(0, '127.0.0.1', () => {
          const addr = fixtureServer.address();
          if (addr && typeof addr === 'object') {
            fixtureUrl = `http://127.0.0.1:${addr.port}`;
          }
          resolve();
        });
      });
    });

    afterAll(async () => {
      await new Promise<void>((resolve) => fixtureServer.close(() => resolve()));
      await instance.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    it('enforces auth, CSRF, Origin, UUID validation, 404, and SSRF checks on /api/capture/jobs', async () => {
      const missingId = '550e8400-e29b-41d4-a716-446655440000';

      // Unauthenticated 401
      expect(
        (await request(instance.app).post('/api/capture/jobs').set('Host', hostHeader).send({})).status,
      ).toBe(401);
      expect(
        (await request(instance.app).get(`/api/capture/jobs/${missingId}`).set('Host', hostHeader)).status,
      ).toBe(401);
      expect(
        (await request(instance.app).delete(`/api/capture/jobs/${missingId}`).set('Host', hostHeader)).status,
      ).toBe(401);

      const agent = request.agent(instance.app);
      const unlock = await agent
        .post('/api/auth/unlock')
        .set('Host', hostHeader)
        .send({ token: instance.auth.getUnlockToken() });
      expect(unlock.status).toBe(200);
      const csrf = unlock.body.csrfToken as string;

      // Missing CSRF -> 403
      const noCsrf = await agent
        .post('/api/capture/jobs')
        .set('Host', hostHeader)
        .send({ url: fixtureUrl, targets: [{ deviceId: 'iphone-16' }] });
      expect(noCsrf.status).toBe(403);
      expect(noCsrf.body.code).toBe('CSRF_INVALID');

      // Foreign Origin -> 403
      const badOrigin = await agent
        .delete(`/api/capture/jobs/${missingId}`)
        .set('Host', hostHeader)
        .set('Origin', 'https://evil.example')
        .set('X-CSRF-Token', csrf);
      expect(badOrigin.status).toBe(403);
      expect(badOrigin.body.code).toBe('ORIGIN_BLOCKED');

      // Malformed UUID -> 400
      expect(
        (await agent.get('/api/capture/jobs/not-a-uuid').set('Host', hostHeader)).status,
      ).toBe(400);
      expect(
        (
          await agent
            .delete('/api/capture/jobs/not-a-uuid')
            .set('Host', hostHeader)
            .set('X-CSRF-Token', csrf)
        ).status,
      ).toBe(400);

      // Unknown valid UUID -> 404
      expect(
        (await agent.get(`/api/capture/jobs/${missingId}`).set('Host', hostHeader)).status,
      ).toBe(404);
      expect(
        (
          await agent
            .delete(`/api/capture/jobs/${missingId}`)
            .set('Host', hostHeader)
            .set('X-CSRF-Token', csrf)
        ).status,
      ).toBe(404);

      // Single-URL SSRF / localhost-disabled -> 400
      const metaBlocked = await agent
        .post('/api/capture/jobs')
        .set('Host', hostHeader)
        .set('X-CSRF-Token', csrf)
        .send({
          url: 'http://169.254.169.254/latest/meta-data/',
          allowLocalhost: true,
          targets: [{ deviceId: 'iphone-16' }],
        });
      expect(metaBlocked.status).toBe(400);
      expect(metaBlocked.body.code).toBe('SSRF_METADATA_BLOCKED');

      const localBlocked = await agent
        .post('/api/capture/jobs')
        .set('Host', hostHeader)
        .set('X-CSRF-Token', csrf)
        .send({
          url: fixtureUrl,
          allowLocalhost: false,
          targets: [{ deviceId: 'iphone-16' }],
        });
      expect(localBlocked.status).toBe(400);
      expect(localBlocked.body.code).toBe('LOCALHOST_NOT_ENABLED');
    });

    it('tracks async job progress for single-URL, multi-URL batches, and failed jobs', async () => {
      const agent = request.agent(instance.app);
      const unlock = await agent
        .post('/api/auth/unlock')
        .set('Host', hostHeader)
        .send({ token: instance.auth.getUnlockToken() });
      const csrf = unlock.body.csrfToken as string;

      // 1. Multi-URL batch with deviceOrientations
      const startRes = await agent
        .post('/api/capture/jobs')
        .set('Host', hostHeader)
        .set('X-CSRF-Token', csrf)
        .send({
          urls: [fixtureUrl, `${fixtureUrl}/pricing`],
          allowLocalhost: true,
          orientation: 'portrait',
          deviceOrientations: { 'iphone-fold-unfolded': 'landscape' },
          targets: [
            { deviceId: 'iphone-fold-unfolded', dpr: 1 },
            { deviceId: 'iphone-16', dpr: 1 },
          ],
          mode: 'viewport',
          format: 'png',
          waitMs: 20,
        });
      expect(startRes.status).toBe(202);
      expect(startRes.body.totalSteps).toBe(4);
      const jobId = startRes.body.jobId as string;

      const finalState = await pollJobUntilTerminal(agent, hostHeader, jobId);
      expect(finalState.status).toBe('completed');
      expect(finalState.completedSteps).toBe(4);
      expect(finalState.results).toHaveLength(4);
      expect(finalState.errors).toEqual([]);
      expect(finalState.currentDeviceId).toBeUndefined();
      expect(finalState.results.some((r) => r.deviceId === 'iphone-fold-unfolded' && r.orientation === 'landscape')).toBe(true);

      // 2. Failure reporting -> status: 'failed' with structured error
      const failStart = await agent
        .post('/api/capture/jobs')
        .set('Host', hostHeader)
        .set('X-CSRF-Token', csrf)
        .send({
          url: fixtureUrl,
          allowLocalhost: true,
          targets: [{ deviceId: 'unknown-device-xyz' }],
          mode: 'viewport',
          format: 'png',
          waitMs: 0,
        });
      expect(failStart.status).toBe(202);
      const failedState = await pollJobUntilTerminal(agent, hostHeader, failStart.body.jobId as string);
      expect(failedState.status).toBe('failed');
      expect(failedState.completedSteps).toBe(1);
      expect(failedState.results).toHaveLength(0);
      expect(failedState.errors).toHaveLength(1);
      expect(failedState.errors[0]?.deviceId).toBe('unknown-device-xyz');
      expect(failedState.errors[0]?.message).toContain('Unknown device preset');
    }, 30_000);

    it('cancels active and queued jobs cleanly via DELETE /api/capture/jobs/:id without leaking slots', async () => {
      const agent = request.agent(instance.app);
      const unlock = await agent
        .post('/api/auth/unlock')
        .set('Host', hostHeader)
        .send({ token: instance.auth.getUnlockToken() });
      const csrf = unlock.body.csrfToken as string;

      // Start slow job 1 (holds maxConcurrentCaptures=1)
      const job1Start = await agent
        .post('/api/capture/jobs')
        .set('Host', hostHeader)
        .set('X-CSRF-Token', csrf)
        .send({
          url: fixtureUrl,
          allowLocalhost: true,
          targets: [
            { deviceId: 'iphone-16', dpr: 1 },
            { deviceId: 'iphone-se', dpr: 1 },
            { deviceId: 'ipad-mini', dpr: 1 },
          ],
          mode: 'viewport',
          format: 'png',
          waitMs: 2500,
        });
      expect(job1Start.status).toBe(202);
      const job1Id = job1Start.body.jobId as string;

      // Queue job 2 while slot is busy
      const job2Start = await agent
        .post('/api/capture/jobs')
        .set('Host', hostHeader)
        .set('X-CSRF-Token', csrf)
        .send({
          url: fixtureUrl,
          allowLocalhost: true,
          targets: [{ deviceId: 'iphone-16', dpr: 1 }],
          mode: 'viewport',
          format: 'png',
          waitMs: 100,
        });
      expect(job2Start.status).toBe(202);
      const job2Id = job2Start.body.jobId as string;

      // Wait briefly so job 1 enters running, then cancel queued job 2 first
      await new Promise((r) => setTimeout(r, 150));
      const cancelQueued = await agent
        .delete(`/api/capture/jobs/${job2Id}`)
        .set('Host', hostHeader)
        .set('X-CSRF-Token', csrf);
      expect(cancelQueued.status).toBe(200);
      expect(cancelQueued.body.status).toBe('cancelled');

      // Cancel running job 1
      const cancelRunning = await agent
        .delete(`/api/capture/jobs/${job1Id}`)
        .set('Host', hostHeader)
        .set('X-CSRF-Token', csrf);
      expect(cancelRunning.status).toBe(200);
      expect(cancelRunning.body.status).toBe('cancelled');

      // Idempotent second DELETE
      const cancelAgain = await agent
        .delete(`/api/capture/jobs/${job1Id}`)
        .set('Host', hostHeader)
        .set('X-CSRF-Token', csrf);
      expect(cancelAgain.status).toBe(200);
      expect(cancelAgain.body.status).toBe('cancelled');

      const job1Final = await pollJobUntilTerminal(agent, hostHeader, job1Id);
      expect(job1Final.status).toBe('cancelled');
      expect(job1Final.completedSteps).toBeLessThan(3);

      // Verify slot was cleanly freed: a fresh job completes normally
      const followUpStart = await agent
        .post('/api/capture/jobs')
        .set('Host', hostHeader)
        .set('X-CSRF-Token', csrf)
        .send({
          url: fixtureUrl,
          allowLocalhost: true,
          targets: [{ deviceId: 'iphone-16', dpr: 1 }],
          mode: 'viewport',
          format: 'png',
          waitMs: 20,
        });
      expect(followUpStart.status).toBe(202);
      const followUpFinal = await pollJobUntilTerminal(agent, hostHeader, followUpStart.body.jobId as string);
      expect(followUpFinal.status).toBe('completed');
      expect(followUpFinal.results).toHaveLength(1);
    }, 30_000);

    it('enforces jobCancel (60/min) and jobPoll (240/min) rate limiters with 429 + Retry-After', async () => {
      const rateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'screnner-job-rate-'));
      const rateInstance = createApp(createConfig({ port: 4296, dataDir: rateDir, isProduction: true }));
      try {
        const agent = request.agent(rateInstance.app);
        const rateHost = '127.0.0.1:4296';
        const unlock = await agent
          .post('/api/auth/unlock')
          .set('Host', rateHost)
          .send({ token: rateInstance.auth.getUnlockToken() });
        const csrf = unlock.body.csrfToken as string;
        const missingId = '550e8400-e29b-41d4-a716-446655440000';

        for (let i = 0; i < 60; i += 1) {
          const res = await agent
            .delete(`/api/capture/jobs/${missingId}`)
            .set('Host', rateHost)
            .set('X-CSRF-Token', csrf);
          expect(res.status).toBe(404);
        }
        const cancelLimited = await agent
          .delete(`/api/capture/jobs/${missingId}`)
          .set('Host', rateHost)
          .set('X-CSRF-Token', csrf);
        expect(cancelLimited.status).toBe(429);
        expect(cancelLimited.body.code).toBe('RATE_LIMITED');
        expect(Number(cancelLimited.headers['retry-after'])).toBeGreaterThanOrEqual(1);

        for (let i = 0; i < 240; i += 1) {
          const res = await agent.get(`/api/capture/jobs/${missingId}`).set('Host', rateHost);
          expect(res.status).toBe(404);
        }
        const pollLimited = await agent.get(`/api/capture/jobs/${missingId}`).set('Host', rateHost);
        expect(pollLimited.status).toBe(429);
        expect(pollLimited.body.code).toBe('RATE_LIMITED');
        expect(Number(pollLimited.headers['retry-after'])).toBeGreaterThanOrEqual(1);
      } finally {
        await rateInstance.close();
        fs.rmSync(rateDir, { recursive: true, force: true });
      }
    });
  });
});
