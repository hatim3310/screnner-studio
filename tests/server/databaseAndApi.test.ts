import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp, type AppInstance } from '../../server/app.js';
import { createConfig } from '../../server/config.js';

function insertDummyCapture(
  instance: AppInstance,
  capturesDir: string,
  opts: {
    index: number;
    url?: string;
    deviceName?: string;
    pageTitle?: string;
    category?: string;
    createFile?: boolean;
  },
) {
  const id = crypto.randomUUID();
  const fileName = `${id}.png`;
  if (opts.createFile !== false) {
    fs.writeFileSync(path.join(capturesDir, fileName), Buffer.from('PNG_DUMMY'));
  }
  const url = opts.url ?? `https://example.com/page-${opts.index}`;
  return instance.db.insertCapture({
    id,
    url,
    normalizedUrl: url,
    pageTitle: opts.pageTitle ?? `Page ${opts.index}`,
    deviceId: 'desktop-fhd',
    deviceName: opts.deviceName ?? 'Desktop 1080p',
    category: opts.category ?? 'desktop',
    width: 1920,
    height: 1080,
    outputWidth: 1920,
    outputHeight: 1080,
    dpr: 1,
    orientation: 'portrait',
    mode: 'viewport',
    format: 'png',
    selector: null,
    clipJson: null,
    framed: false,
    fileName,
    fileSize: 9,
    sha256: 'a'.repeat(64),
    durationMs: 10,
  });
}

describe('Gallery DB Persistence, Pagination, LIKE Escaping & Purge (>200 Captures)', () => {
  let tmpDir: string;
  let instance: AppInstance;
  const hostHeader = '127.0.0.1:4295';

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'screnner-db-test-'));
    const config = createConfig({ port: 4295, dataDir: tmpDir, isProduction: true });
    instance = createApp(config);
  });

  afterAll(async () => {
    await instance.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('purges >200 captures atomically from both SQLite and disk without orphan leaks', async () => {
    const capturesDir = path.join(tmpDir, 'captures');
    for (let i = 0; i < 205; i += 1) {
      insertDummyCapture(instance, capturesDir, {
        index: i,
        createFile: i !== 10, // Also verify ENOENT on missing file #10 does not abort purge
      });
    }

    expect(instance.db.getCaptureStats().totalCaptures).toBe(205);
    expect(fs.readdirSync(capturesDir).length).toBe(204);

    const agent = request.agent(instance.app);
    const unlock = await agent
      .post('/api/auth/unlock')
      .set('Host', hostHeader)
      .send({ token: instance.auth.getUnlockToken() });
    expect(unlock.status).toBe(200);
    const csrf = unlock.body.csrfToken as string;

    const purgeRes = await agent
      .delete('/api/captures')
      .set('Host', hostHeader)
      .set('X-CSRF-Token', csrf);
    expect(purgeRes.status).toBe(200);
    expect(purgeRes.body).toEqual({ ok: true, deletedCount: 205 });
    expect(instance.db.getCaptureStats().totalCaptures).toBe(0);
    expect(fs.readdirSync(capturesDir).length).toBe(0);
  });

  it('supports paginated GET /api/captures with accurate total, LIKE escaping, and strict Zod query validation', async () => {
    const capturesDir = path.join(tmpDir, 'captures');

    insertDummyCapture(instance, capturesDir, {
      index: 1,
      url: 'https://example.com/100%25_discount',
      pageTitle: '100%_Literal_Title',
      category: 'mobile',
    });
    insertDummyCapture(instance, capturesDir, {
      index: 2,
      url: 'https://example.com/regular-alpha',
      pageTitle: 'Regular Alpha',
      category: 'mobile',
    });
    insertDummyCapture(instance, capturesDir, {
      index: 3,
      url: 'https://example.com/regular-beta',
      pageTitle: 'Regular Beta',
      category: 'desktop',
    });
    insertDummyCapture(instance, capturesDir, {
      index: 4,
      url: 'https://example.com/regular-gamma',
      pageTitle: 'Regular Gamma',
      category: 'desktop',
    });

    const agent = request.agent(instance.app);
    const unlock = await agent
      .post('/api/auth/unlock')
      .set('Host', hostHeader)
      .send({ token: instance.auth.getUnlockToken() });
    expect(unlock.status).toBe(200);

    // 1. Pagination + total count
    const page1 = await agent
      .get('/api/captures?limit=2&offset=0')
      .set('Host', hostHeader);
    expect(page1.status).toBe(200);
    expect(page1.body.total).toBe(4);
    expect(page1.body.limit).toBe(2);
    expect(page1.body.offset).toBe(0);
    expect(page1.body.captures).toHaveLength(2);
    // Ordered newest first (rowid DESC tie-breaker)
    expect(page1.body.captures[0].pageTitle).toBe('Regular Gamma');
    expect(page1.body.captures[1].pageTitle).toBe('Regular Beta');

    // 2. Offset beyond total still preserves accurate total
    const emptyPage = await agent
      .get('/api/captures?limit=10&offset=50')
      .set('Host', hostHeader);
    expect(emptyPage.status).toBe(200);
    expect(emptyPage.body.total).toBe(4);
    expect(emptyPage.body.captures).toHaveLength(0);

    // 3. Literal % and _ in search do NOT act as SQL LIKE wildcards
    const searchLiteral = await agent
      .get(`/api/captures?search=${encodeURIComponent('100%_Literal')}`)
      .set('Host', hostHeader);
    expect(searchLiteral.status).toBe(200);
    expect(searchLiteral.body.total).toBe(1);
    expect(searchLiteral.body.captures[0].pageTitle).toBe('100%_Literal_Title');

    // 4. Category filtering
    const mobileOnly = await agent
      .get('/api/captures?category=mobile')
      .set('Host', hostHeader);
    expect(mobileOnly.status).toBe(200);
    expect(mobileOnly.body.total).toBe(2);

    // 5. Invalid limit / offset / category rejected with 400
    for (const badQuery of ['limit=0', 'limit=-5', 'limit=abc', 'limit=201', 'offset=-1', 'category=invalid']) {
      const badRes = await agent
        .get(`/api/captures?${badQuery}`)
        .set('Host', hostHeader);
      expect(badRes.status).toBe(400);
    }

    // 6. Direct db.listCaptures remains backward-compatible and handles NaN safely
    const legacy = instance.db.listCaptures({ limit: Number.NaN, offset: Number.NaN });
    expect(legacy).toHaveLength(4);
  });
});
