import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createConfig } from '../../server/config.js';
import { ScrennerDatabase } from '../../server/db/database.js';
import { CaptureEngine } from '../../server/engine/captureEngine.js';
import {
  ResponseTooLargeError,
  SsrfBlockedError,
  createPinnedLookup,
  executePinnedHttpRequest,
} from '../../server/security/ssrfTransport.js';

describe('Zero-Trust SSRF Transport & Playwright Firewall', () => {
  let tmpDir: string;
  let db: ScrennerDatabase;
  let engine: CaptureEngine;
  let serverA: http.Server;
  let serverB: http.Server;
  let portA: number;
  let portB: number;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'screnner-ssrf-test-'));
    const config = createConfig({ port: 4299, dataDir: tmpDir, isProduction: true });
    db = new ScrennerDatabase(config.dbPath);
    engine = new CaptureEngine(config, db);

    serverA = http.createServer((req, res) => {
      if (req.url === '/redirect-imds') {
        res.statusCode = 302;
        res.setHeader('Location', 'http://169.254.169.254/latest/meta-data/');
        res.end();
        return;
      }
      if (req.url === '/redirect-private') {
        res.statusCode = 307;
        res.setHeader('Location', 'http://192.168.1.10/admin');
        res.end();
        return;
      }
      if (req.url === '/redirect-file') {
        res.statusCode = 302;
        res.setHeader('Location', 'file:///C:/Windows/win.ini');
        res.end();
        return;
      }
      if (req.url === '/redirect-self-port') {
        res.statusCode = 302;
        res.setHeader('Location', 'http://127.0.0.1:4299/api/auth/status');
        res.end();
        return;
      }
      if (req.url === '/redirect-relative') {
        res.statusCode = 302;
        res.setHeader('Set-Cookie', 'hop_sid=alpha123; Path=/; HttpOnly');
        res.setHeader('Location', '/final-target');
        res.end();
        return;
      }
      if (req.url === '/final-target') {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(`<!doctype html><html><head><title>Redirected OK</title></head><body><div id="info">${req.headers.cookie ?? ''} | ${req.url}</div></body></html>`);
        return;
      }
      if (req.url === '/redirect-cross-origin') {
        res.statusCode = 302;
        res.setHeader('Location', `http://127.0.0.1:${portB}/echo-headers`);
        res.end();
        return;
      }
      if (req.url === '/redirect-303-post') {
        res.statusCode = 303;
        res.setHeader('Location', '/echo-method');
        res.end();
        return;
      }
      if (req.url === '/redirect-308-post') {
        res.statusCode = 308;
        res.setHeader('Location', '/echo-method');
        res.end();
        return;
      }
      if (req.url === '/echo-method') {
        const chunks: Buffer[] = [];
        req.on('data', (c: Buffer) => chunks.push(c));
        req.on('end', () => {
          res.setHeader('Content-Type', 'application/json');
          res.end(
            JSON.stringify({
              method: req.method,
              body: Buffer.concat(chunks).toString('utf8'),
              contentType: req.headers['content-type'] ?? null,
            }),
          );
        });
        return;
      }
      if (req.url === '/loop') {
        res.statusCode = 302;
        res.setHeader('Location', '/loop');
        res.end();
        return;
      }
      if (req.url === '/gzip-bomb') {
        const payload = Buffer.alloc(128 * 1024, 65);
        const compressed = zlib.gzipSync(payload);
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Content-Type', 'text/plain');
        res.end(compressed);
        return;
      }
      if (req.url === '/ws-and-sw-page') {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.end(`<!doctype html>
          <html><head><title>WS and SW Probe</title></head>
          <body>
            <div id="status">pending</div>
            <script>
              const ws = new WebSocket('ws://127.0.0.1:${portA}/ws');
              ws.addEventListener('error', () => { document.getElementById('status').textContent = 'ws-blocked'; });
              ws.addEventListener('close', () => { document.getElementById('status').textContent = 'ws-blocked'; });
              if ('serviceWorker' in navigator) {
                navigator.serviceWorker.register('/sw.js').catch(() => {});
              }
            </script>
          </body></html>`);
        return;
      }
      if (req.url === '/redirect-to-b') {
        res.statusCode = 302;
        res.setHeader('Location', `http://127.0.0.1:${portB}/landed`);
        res.end();
        return;
      }

      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end('<html><body>OK</body></html>');
    });

    serverB = http.createServer((req, res) => {
      if (req.url === '/echo-headers') {
        res.setHeader('Content-Type', 'application/json');
        res.end(
          JSON.stringify({
            authorization: req.headers.authorization ?? null,
            proxyAuthorization: req.headers['proxy-authorization'] ?? null,
            cookie: req.headers.cookie ?? null,
          }),
        );
        return;
      }
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.end('<!doctype html><html><head><title>Server B Landed</title></head><body><main id="b-main" style="width:200px;height:120px;">Landed on B</main></body></html>');
    });

    await new Promise<void>((resolve) => {
      serverA.listen(0, '127.0.0.1', () => {
        const addr = serverA.address();
        if (addr && typeof addr === 'object') portA = addr.port;
        resolve();
      });
    });

    await new Promise<void>((resolve) => {
      serverB.listen(0, '127.0.0.1', () => {
        const addr = serverB.address();
        if (addr && typeof addr === 'object') portB = addr.port;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await engine.shutdown();
    db.close();
    await new Promise<void>((resolve) => serverA.close(() => resolve()));
    await new Promise<void>((resolve) => serverB.close(() => resolve()));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('createPinnedLookup handles Node 24 opts.all: true and single-address lookup while blocking unexpected hosts', async () => {
    const lookup = createPinnedLookup('pinned.example', [
      { address: '93.184.216.34', family: 4 },
      { address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 },
    ]);

    const allResult = await new Promise<unknown>((resolve, reject) => {
      lookup('pinned.example', { all: true }, (err, addresses) => {
        if (err) reject(err);
        else resolve(addresses);
      });
    });
    expect(allResult).toEqual([
      { address: '93.184.216.34', family: 4 },
      { address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 },
    ]);

    const v6Only = await new Promise<{ address: string; family?: number }>((resolve, reject) => {
      lookup('pinned.example', { family: 6 }, (err, address, family) => {
        if (err) reject(err);
        else resolve({ address: String(address), family });
      });
    });
    expect(v6Only).toEqual({ address: '2606:2800:220:1:248:1893:25c8:1946', family: 6 });

    await expect(
      new Promise((resolve, reject) => {
        lookup('other.example', { all: true }, (err, addresses) => {
          if (err) reject(err);
          else resolve(addresses);
        });
      }),
    ).rejects.toThrow(/Blocked unexpected DNS lookup/);
  });

  it('pins DNS resolution without falling back to OS DNS (preventing DNS rebinding TOCTOU)', async () => {
    let lookupCalls = 0;
    const res = await executePinnedHttpRequest({
      url: `http://rebind-test.invalid:${portA}/final-target`,
      allowLocalhost: true,
      blockedLoopbackPorts: [4299],
      dnsLookup: async () => {
        lookupCalls += 1;
        return [{ address: '127.0.0.1', family: 4 }];
      },
    });
    expect(res.status).toBe(200);
    expect(res.body.toString('utf8')).toContain('/final-target');
    expect(lookupCalls).toBe(1);
  });

  it('blocks 30x redirects to metadata, private LAN, file://, and self-port targets', async () => {
    const auditEvents: string[] = [];

    for (const endpoint of ['/redirect-imds', '/redirect-private', '/redirect-file', '/redirect-self-port']) {
      await expect(
        executePinnedHttpRequest({
          url: `http://127.0.0.1:${portA}${endpoint}`,
          allowLocalhost: true,
          blockedLoopbackPorts: [4299],
          onAuditEvent: (eventType) => auditEvents.push(eventType),
        }),
      ).rejects.toBeInstanceOf(SsrfBlockedError);
    }

    expect(auditEvents).toEqual([
      'REDIRECT_SSRF_BLOCKED',
      'REDIRECT_SSRF_BLOCKED',
      'REDIRECT_SSRF_BLOCKED',
      'REDIRECT_SSRF_BLOCKED',
    ]);
  });

  it('enforces RFC 9110 redirect method transitions, strips cross-origin credentials, propagates cookies, and caps redirects/bytes', async () => {
    // 1. Cross-origin redirect strips Authorization, Proxy-Authorization, Cookie
    const crossRes = await executePinnedHttpRequest({
      url: `http://127.0.0.1:${portA}/redirect-cross-origin`,
      headers: {
        authorization: 'Bearer secret-token',
        'proxy-authorization': 'Basic abc',
        cookie: 'session=secret',
      },
      allowLocalhost: true,
      blockedLoopbackPorts: [4299],
    });
    const echoed = JSON.parse(crossRes.body.toString('utf8')) as {
      authorization: string | null;
      proxyAuthorization: string | null;
      cookie: string | null;
    };
    expect(echoed).toEqual({ authorization: null, proxyAuthorization: null, cookie: null });

    // 2. 303 converts POST -> GET and drops body/content-type
    const res303 = await executePinnedHttpRequest({
      url: `http://127.0.0.1:${portA}/redirect-303-post`,
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: Buffer.from('{"hello":"world"}'),
      allowLocalhost: true,
      blockedLoopbackPorts: [4299],
    });
    expect(JSON.parse(res303.body.toString('utf8'))).toEqual({
      method: 'GET',
      body: '',
      contentType: null,
    });

    // 3. 308 preserves POST and body
    const res308 = await executePinnedHttpRequest({
      url: `http://127.0.0.1:${portA}/redirect-308-post`,
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: Buffer.from('{"hello":"world"}'),
      allowLocalhost: true,
      blockedLoopbackPorts: [4299],
    });
    expect(JSON.parse(res308.body.toString('utf8'))).toEqual({
      method: 'POST',
      body: '{"hello":"world"}',
      contentType: 'application/json',
    });

    // 4. Intermediate 302 Set-Cookie propagates to final hop
    const jar = new Map<string, string>();
    const cookieRes = await executePinnedHttpRequest({
      url: `http://127.0.0.1:${portA}/redirect-relative`,
      allowLocalhost: true,
      blockedLoopbackPorts: [4299],
      setCookies: async (_url, cookies) => {
        for (const c of cookies) jar.set(c.name, c.value);
      },
      getCookies: async () => {
        if (jar.size === 0) return undefined;
        return Array.from(jar.entries())
          .map(([k, v]) => `${k}=${v}`)
          .join('; ');
      },
    });
    expect(cookieRes.finalUrl).toBe(`http://127.0.0.1:${portA}/final-target`);
    expect(cookieRes.body.toString('utf8')).toContain('hop_sid=alpha123');

    // 5. Redirect limit exceeded
    await expect(
      executePinnedHttpRequest({
        url: `http://127.0.0.1:${portA}/loop`,
        allowLocalhost: true,
        blockedLoopbackPorts: [4299],
        maxRedirects: 3,
      }),
    ).rejects.toThrow(/Redirect chain exceeded/);

    // 6. Decompressed zip-bomb size limit
    await expect(
      executePinnedHttpRequest({
        url: `http://127.0.0.1:${portA}/gzip-bomb`,
        allowLocalhost: true,
        blockedLoopbackPorts: [4299],
        maxResponseBytes: 32 * 1024,
      }),
    ).rejects.toBeInstanceOf(ResponseTooLargeError);
  });

  it('blocks 302 redirect to IMDS in real Playwright CaptureEngine without swallowing ERR_ACCESS_DENIED, updates page.url on valid redirect, and blocks WebSockets', async () => {
    // 1. Blocked redirect fails capture cleanly instead of screenshotting chrome-error://
    const blockedCapture = await engine.capture({
      url: `http://127.0.0.1:${portA}/redirect-imds`,
      allowLocalhost: true,
      targets: [{ deviceId: 'desktop-fhd', orientation: 'portrait', dpr: 1 }],
      mode: 'viewport',
      format: 'png',
      quality: 90,
      colorScheme: 'light',
      reducedMotion: false,
      blockTrackers: true,
      framed: false,
      showFoldCrease: false,
      selectorPadding: 0,
      waitMs: 50,
      hideScrollbars: true,
    });
    expect(blockedCapture.captures).toHaveLength(0);
    expect(blockedCapture.errors).toHaveLength(1);
    const eventsAfterRedirect = db.listSecurityEvents(20).map((e) => e.eventType);
    expect(eventsAfterRedirect).toContain('REDIRECT_SSRF_BLOCKED');

    // 2. Valid 302 redirect updates inspected URL / page content accurately via safeGoto
    const inspectRedirect = await engine.inspectPage({
      url: `http://127.0.0.1:${portA}/redirect-to-b`,
      allowLocalhost: true,
      deviceId: 'desktop-fhd',
      orientation: 'portrait',
      colorScheme: 'light',
      blockTrackers: true,
      waitMs: 50,
    });
    expect(inspectRedirect.pageTitle).toBe('Server B Landed');
    expect(inspectRedirect.elements.map((e) => e.selector)).toContain('#b-main');

    // 3. WebSocket outbound connection is blocked and audited
    const wsCapture = await engine.capture({
      url: `http://127.0.0.1:${portA}/ws-and-sw-page`,
      allowLocalhost: true,
      targets: [{ deviceId: 'desktop-fhd', orientation: 'portrait', dpr: 1 }],
      mode: 'viewport',
      format: 'png',
      quality: 90,
      colorScheme: 'light',
      reducedMotion: false,
      blockTrackers: true,
      framed: false,
      showFoldCrease: false,
      selectorPadding: 0,
      waitMs: 250,
      hideScrollbars: true,
    });
    expect(wsCapture.captures).toHaveLength(1);
    const eventsAfterWs = db.listSecurityEvents(20).map((e) => e.eventType);
    expect(eventsAfterWs).toContain('WEBSOCKET_SSRF_BLOCKED');
  });
});
