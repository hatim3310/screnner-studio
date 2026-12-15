import type { Response } from 'express';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ScrennerDatabase } from '../../server/db/database.js';
import {
  createRateLimiter,
  createRateLimiters,
  type AuthenticatedRequest,
} from '../../server/security/middleware.js';

function createMockReq(sessionId: string): AuthenticatedRequest {
  return {
    ip: '127.0.0.1',
    originalUrl: '/api/test',
    scrennerSession: {
      sessionId,
      csrfToken: 'csrf',
      createdAt: 0,
      lastSeenAt: 0,
    },
  } as unknown as AuthenticatedRequest;
}

function createMockRes() {
  let statusCode = 200;
  const headers: Record<string, string> = {};
  let body: unknown = null;

  const res = {
    setHeader: (name: string, val: string) => {
      headers[name.toLowerCase()] = val;
    },
    status: (code: number) => {
      statusCode = code;
      return res;
    },
    json: (payload: unknown) => {
      body = payload;
      return res;
    },
  } as unknown as Response;

  return {
    res,
    getStatus: () => statusCode,
    getHeaders: () => headers,
    getBody: () => body,
  };
}

describe('Rate Limiter Pruning & Bucket Configuration', () => {
  let db: ScrennerDatabase;

  beforeEach(() => {
    db = new ScrennerDatabase(':memory:');
  });

  afterEach(() => {
    db.close();
  });

  it('prunes expired keys lazily using deterministic clock and caps maxTrackedKeys', () => {
    let nowMs = 1_000_000;
    const limiter = createRateLimiter({
      windowMs: 60_000,
      maxRequests: 3,
      bucketName: 'test-bucket',
      db,
      maxTrackedKeys: 5,
      pruneIntervalMs: 60_000,
      now: () => nowMs,
    });

    // Populate 5 distinct keys
    for (let i = 1; i <= 5; i += 1) {
      let calledNext = false;
      limiter(createMockReq(`session-${i}`), createMockRes().res, () => {
        calledNext = true;
      });
      expect(calledNext).toBe(true);
    }
    expect(limiter.trackedKeyCount()).toBe(5);

    // Advance clock past windowMs + pruneIntervalMs and send 1 new request -> old 5 keys pruned
    nowMs += 65_000;
    let nextCalled = false;
    limiter(createMockReq('session-fresh'), createMockRes().res, () => {
      nextCalled = true;
    });
    expect(nextCalled).toBe(true);
    expect(limiter.trackedKeyCount()).toBe(1);

    // Flood 12 active keys within the same window -> bounded to maxTrackedKeys (5)
    for (let i = 0; i < 12; i += 1) {
      limiter(createMockReq(`flood-${i}`), createMockRes().res, () => undefined);
    }
    expect(limiter.trackedKeyCount()).toBeLessThanOrEqual(5);

    // Advance past window and call explicit prune() -> drops to 0
    nowMs += 65_000;
    limiter.prune();
    expect(limiter.trackedKeyCount()).toBe(0);
  });

  it('enforces maxRequests and emits Retry-After + 429 RATE_LIMITED', () => {
    const nowMs = 5_000;
    const limiter = createRateLimiter({
      windowMs: 10_000,
      maxRequests: 2,
      bucketName: 'strict-bucket',
      db,
      now: () => nowMs,
    });

    for (let i = 0; i < 2; i += 1) {
      let ok = false;
      limiter(createMockReq('s1'), createMockRes().res, () => {
        ok = true;
      });
      expect(ok).toBe(true);
    }

    const mock = createMockRes();
    let blockedNext = false;
    limiter(createMockReq('s1'), mock.res, () => {
      blockedNext = true;
    });
    expect(blockedNext).toBe(false);
    expect(mock.getStatus()).toBe(429);
    expect(mock.getHeaders()['retry-after']).toBe('10');
    expect((mock.getBody() as { code: string }).code).toBe('RATE_LIMITED');
  });

  it('createRateLimiters exposes all expected M1a + M1b buckets', () => {
    const limiters = createRateLimiters(db);
    expect(typeof limiters.auth).toBe('function');
    expect(typeof limiters.capture).toBe('function');
    expect(typeof limiters.jobPoll).toBe('function');
    expect(typeof limiters.jobCancel).toBe('function');
    expect(typeof limiters.crawl).toBe('function');
    expect(typeof limiters.exportZip).toBe('function');
  });
});
