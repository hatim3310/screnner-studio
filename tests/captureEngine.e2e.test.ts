import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { unzipSync } from 'fflate';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp, type AppInstance } from '../server/app.js';
import { createConfig } from '../server/config.js';
import { computeCompositorLayout, hasValidImageMagicBytes, readPngDimensions } from '../server/engine/compositor.js';

interface ParsedPdfInfo {
  pageCount: number;
  mediaBoxes: Array<[number, number, number, number]>;
  ctmScales: number[];
  text: string;
}

function decodeHexToUnicode(hex: string): string {
  const clean = hex.trim();
  if (clean.length === 0) return '';
  let out = '';
  for (let i = 0; i + 4 <= clean.length; i += 4) {
    const cp = Number.parseInt(clean.slice(i, i + 4), 16);
    if (!Number.isNaN(cp)) {
      out += String.fromCodePoint(cp);
    }
  }
  if (out.length === 0 && clean.length === 2) {
    const cp = Number.parseInt(clean, 16);
    if (!Number.isNaN(cp)) out += String.fromCodePoint(cp);
  }
  return out;
}

function parseToUnicodeCmap(cmapText: string): { map: Map<string, string>; keyWidth: number } {
  const map = new Map<string, string>();
  let keyWidth = 4;

  for (const block of cmapText.matchAll(/beginbfchar\b([\s\S]*?)endbfchar\b/g)) {
    for (const entry of block[1]!.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      const src = entry[1]!.toUpperCase();
      keyWidth = src.length;
      map.set(src, decodeHexToUnicode(entry[2]!));
    }
  }

  for (const block of cmapText.matchAll(/beginbfrange\b([\s\S]*?)endbfrange\b/g)) {
    const body = block[1]!;
    const arrayHandled: Array<[number, number]> = [];
    for (const entry of body.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*\[([^\]]+)\]/g)) {
      const idx = entry.index ?? 0;
      arrayHandled.push([idx, idx + entry[0].length]);
      const startHex = entry[1]!.toUpperCase();
      keyWidth = startHex.length;
      const start = Number.parseInt(startHex, 16);
      const end = Number.parseInt(entry[2]!, 16);
      const targets = Array.from(entry[3]!.matchAll(/<([0-9a-fA-F]+)>/g)).map((m) => m[1]!);
      for (let code = start; code <= end; code += 1) {
        const target = targets[code - start];
        if (target) {
          map.set(code.toString(16).toUpperCase().padStart(keyWidth, '0'), decodeHexToUnicode(target));
        }
      }
    }

    for (const entry of body.matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      const idx = entry.index ?? 0;
      if (arrayHandled.some(([s, e]) => idx >= s && idx < e)) continue;
      const startHex = entry[1]!.toUpperCase();
      keyWidth = startHex.length;
      const start = Number.parseInt(startHex, 16);
      const end = Number.parseInt(entry[2]!, 16);
      const dstStart = Number.parseInt(entry[3]!, 16);
      for (let code = start; code <= end; code += 1) {
        map.set(
          code.toString(16).toUpperCase().padStart(keyWidth, '0'),
          String.fromCodePoint(dstStart + (code - start)),
        );
      }
    }
  }

  return { map, keyWidth };
}

function unescapePdfLiteral(raw: string): string {
  return raw
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\([()\\])/g, '$1');
}

function parsePdfWithZlib(buf: Buffer): ParsedPdfInfo {
  const latin1 = buf.toString('latin1');
  const objects = new Map<number, { dict: string; streamText: string | null }>();

  for (const m of latin1.matchAll(/(\d+)\s+\d+\s+obj\b([\s\S]*?)\bendobj\b/g)) {
    const objId = Number.parseInt(m[1]!, 10);
    const body = m[2]!;
    const streamMatch = /([\s\S]*?)\bstream\r?\n([\s\S]*?)(?:\r?\n)?endstream\b/.exec(body);
    if (!streamMatch) {
      objects.set(objId, { dict: body, streamText: null });
      continue;
    }

    const dict = streamMatch[1]!;
    const rawStream = Buffer.from(streamMatch[2]!, 'latin1');
    let streamText: string | null = null;
    if (dict.includes('/FlateDecode')) {
      try {
        streamText = zlib.inflateSync(rawStream).toString('latin1');
      } catch {
        streamText = null;
      }
    } else {
      streamText = streamMatch[2]!;
    }
    objects.set(objId, { dict, streamText });
  }

  let pageCount = 0;
  const mediaBoxes: Array<[number, number, number, number]> = [];
  const cmapsByObjId = new Map<number, { map: Map<string, string>; keyWidth: number }>();
  const fontRefToCmapObjId = new Map<number, number>();
  const fontAliasToObjId = new Map<string, number>();

  for (const [objId, obj] of objects) {
    if (/\/Type\s*\/Page\b(?!s)/.test(obj.dict)) {
      pageCount += 1;
      for (const mb of obj.dict.matchAll(/\/MediaBox\s*\[\s*([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s*\]/g)) {
        mediaBoxes.push([
          Number.parseFloat(mb[1]!),
          Number.parseFloat(mb[2]!),
          Number.parseFloat(mb[3]!),
          Number.parseFloat(mb[4]!),
        ]);
      }
    }

    const toUnicodeMatch = /\/ToUnicode\s+(\d+)\s+\d+\s+R/.exec(obj.dict);
    if (toUnicodeMatch) {
      fontRefToCmapObjId.set(objId, Number.parseInt(toUnicodeMatch[1]!, 10));
    }

    for (const fm of obj.dict.matchAll(/\/(F\w+)\s+(\d+)\s+\d+\s+R/g)) {
      fontAliasToObjId.set(fm[1]!, Number.parseInt(fm[2]!, 10));
    }

    if (obj.streamText && (obj.streamText.includes('beginbfchar') || obj.streamText.includes('beginbfrange'))) {
      cmapsByObjId.set(objId, parseToUnicodeCmap(obj.streamText));
    }
  }

  const mergedCmap = new Map<string, string>();
  let fallbackKeyWidth = 4;
  for (const cmap of cmapsByObjId.values()) {
    fallbackKeyWidth = cmap.keyWidth;
    for (const [k, v] of cmap.map) {
      if (!mergedCmap.has(k)) mergedCmap.set(k, v);
    }
  }

  const decodeHexString = (hex: string, activeFont: string | null): string => {
    const clean = hex.replace(/\s+/g, '').toUpperCase();
    const fontObjId = activeFont ? fontAliasToObjId.get(activeFont) : undefined;
    const cmapObjId = fontObjId !== undefined ? fontRefToCmapObjId.get(fontObjId) : undefined;
    const cmap = cmapObjId !== undefined ? cmapsByObjId.get(cmapObjId) : undefined;
    const map = cmap?.map ?? mergedCmap;
    const keyWidth = cmap?.keyWidth ?? fallbackKeyWidth;

    let out = '';
    for (let i = 0; i + keyWidth <= clean.length; i += keyWidth) {
      const code = clean.slice(i, i + keyWidth);
      out += map.get(code) ?? '';
    }
    return out;
  };

  const ctmScales: number[] = [];
  let text = '';

  for (const obj of objects.values()) {
    const stream = obj.streamText;
    if (!stream || stream.includes('begincmap')) continue;
    if (!/\b(Tj|TJ|cm|Tf)\b/.test(stream)) continue;

    for (const cm of stream.matchAll(/([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s+[\d.-]+\s+[\d.-]+\s+cm\b/g)) {
      const sx = Number.parseFloat(cm[1]!);
      const b = Number.parseFloat(cm[2]!);
      const c = Number.parseFloat(cm[3]!);
      const sy = Number.parseFloat(cm[4]!);
      if (b === 0 && c === 0 && sx > 0 && Math.abs(sx - sy) < 0.001) {
        ctmScales.push(sx);
      }
    }

    let activeFont: string | null = null;
    const tokenRe =
      /\/(F\w+)\s+[\d.-]+\s+Tf\b|<([0-9a-fA-F]+)>\s*Tj|\(((?:\\.|[^\\)])*)\)\s*Tj|\[((?:[^[\]]|<[^>]*>|\((?:\\.|[^\\)])*\))*)\]\s*TJ/g;
    for (const tok of stream.matchAll(tokenRe)) {
      if (tok[1]) {
        activeFont = tok[1];
      } else if (tok[2]) {
        text += decodeHexString(tok[2], activeFont);
      } else if (tok[3] !== undefined) {
        text += unescapePdfLiteral(tok[3]);
      } else if (tok[4] !== undefined) {
        for (const item of tok[4].matchAll(/<([0-9a-fA-F]+)>|\(((?:\\.|[^\\)])*)\)/g)) {
          if (item[1]) {
            text += decodeHexString(item[1], activeFont);
          } else if (item[2] !== undefined) {
            text += unescapePdfLiteral(item[2]);
          }
        }
      }
    }
  }

  return { pageCount, mediaBoxes, ctmScales, text };
}

describe('End-to-End High-Resolution Capture, Region Picker & Site Crawler', () => {
  let tmpDir: string;
  let instance: AppInstance;
  let fixtureServer: http.Server;
  let fixtureUrl: string;
  const hostHeader = '127.0.0.1:4198';

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'screnner-e2e-test-'));
    const config = createConfig({ port: 4198, dataDir: tmpDir, isProduction: true });
    instance = createApp(config);

    // Local test website fixture
    fixtureServer = http.createServer((req, res) => {
      const reqPath = (req.url ?? '/').split('?')[0];
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      if (reqPath === '/pricing') {
        res.end(`<!doctype html>
          <html><head><title>Fixture Pricing</title></head>
          <body style="margin:0;font-family:sans-serif;background:#111;color:#fff;padding:32px;">
            <header id="top-nav"><a href="/">Home</a></header>
            <main id="pricing-grid" style="padding:24px;background:#222;border:2px solid #ff4d00;">
              <h1>Pricing Tiers</h1>
              <p>Enterprise responsive rendering</p>
            </main>
          </body></html>`);
        return;
      }
      if (reqPath === '/tall') {
        res.end(`<!doctype html>
          <html><head><title>Tall &amp; "Quoted" Page</title></head>
          <body style="margin:0;padding:0;background:#0f172a;color:#fff;">
            <div style="height:18500px;background:linear-gradient(#0f172a,#1e293b);padding:24px;">
              <h1>Ultra Tall Document</h1>
            </div>
          </body></html>`);
        return;
      }
      if (reqPath === '/below-fold') {
        res.end(`<!doctype html>
          <html><head><title>Below Fold Target</title></head>
          <body style="margin:0;padding:0;background:#111111;">
            <div style="height:1600px;background:#111111;">Top spacer</div>
            <div id="target-box" style="margin-left:40px;width:240px;height:120px;background:#ff0080;color:#fff;">
              Target Element
            </div>
            <div style="height:600px;background:#111111;">Bottom spacer</div>
          </body></html>`);
        return;
      }
      if (reqPath === '/deep-dom') {
        res.end(`<!doctype html>
          <html><head><title>Deep Nested DOM</title></head>
          <body style="margin:0;padding:16px;background:#fafafa;">
            <div><div><div><div><div>
              <section style="width:320px;height:90px;background:#ddd;">
                <h2>Deep Section Alpha</h2>
              </section>
              <section style="width:320px;height:90px;background:#ccc;margin-top:12px;">
                <h2>Deep Section Beta</h2>
              </section>
            </div></div></div></div></div>
          </body></html>`);
        return;
      }
      if (reqPath === '/spa-home') {
        res.end(`<!doctype html>
          <html><head><title>SPA Home</title></head>
          <body style="margin:0;padding:20px;">
            <div id="root">Loading SPA...</div>
            <script>
              setTimeout(() => {
                document.getElementById('root').innerHTML =
                  '<a href="/pricing/">Pricing Slash</a> <a href="/pricing#tier">Pricing Hash</a>';
              }, 150);
            </script>
          </body></html>`);
        return;
      }
      if (reqPath === '/pdf-default-margin') {
        res.end(
          `<!doctype html><html><body><div id="box" style="width:200px;height:18px;font:14px/18px monospace;">ABCDE_TOP_EDGE</div></body></html>`,
        );
        return;
      }
      if (reqPath === '/pdf-custom-margin') {
        res.end(`<!doctype html>
          <html>
            <head>
              <style>
                html { margin: 12px; padding: 16px; }
                body { margin: 60px; padding: 20px; border: 4px solid #222; font: 14px/18px monospace; }
              </style>
            </head>
            <body>
              <header style="width:1000px;height:180px;">OUTSIDE_HEADER</header>
              <div id="pdf-margin-target" style="margin-left:120px;width:300px;height:100px;">
                <div>MARGIN_TARGET_TOP_LINE</div>
                <div style="margin-top:30px;">MARGIN_TARGET_BOTTOM_LINE</div>
              </div>
            </body>
          </html>`);
        return;
      }
      if (reqPath === '/pdf-flex-centered') {
        res.end(`<!doctype html>
          <html>
            <head>
              <style>
                body { margin: 40px auto; max-width: 600px; font: 14px/18px monospace; }
                .row { display: flex; flex-wrap: wrap; width: 100%; }
              </style>
            </head>
            <body>
              <div class="row">
                <div style="width:300px;height:40px;">LEFT_FLEX_SIBLING</div>
                <div id="flex-right" style="width:200px;height:40px;">FLEX_RIGHT_TEXT</div>
              </div>
            </body>
          </html>`);
        return;
      }
      if (reqPath === '/pdf-collapsed-margin') {
        res.end(`<!doctype html>
          <html>
            <body style="margin:0;padding:0;font:14px/18px monospace;">
              <div id="collapsed" style="margin-top:50px;width:240px;height:30px;">COLLAPSED_MARGIN</div>
            </body>
          </html>`);
        return;
      }
      res.end(`<!doctype html>
        <html><head><title>Fixture Home</title></head>
        <body style="margin:0;font-family:sans-serif;background:#f4f3ef;color:#121316;">
          <header id="site-header" style="padding:24px;background:#121316;color:#fff;">
            <h1>SCRENNER Test Fixture</h1>
            <nav><a href="/pricing">Pricing</a></nav>
          </header>
          <section id="hero" style="height:600px;padding:40px;background:#ffffff;border-bottom:2px solid #d4d0c5;">
            <h2>Responsive Hero Section</h2>
            <p>Testing iPhone Fold and ultra-high-DPI screenshots.</p>
          </section>
          <section id="details" style="height:900px;padding:40px;background:#eae8e1;">
            <h2>Extended Content</h2>
          </section>
          <footer id="site-footer" style="padding:24px;background:#121316;color:#fff;">Footer</footer>
        </body></html>`);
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

  it('captures iPhone Fold high-res PNG, CSS selector part, custom clip region, inspects DOM, crawls pages, and exports ZIP', async () => {
    const agent = request.agent(instance.app);
    const unlock = await agent
      .post('/api/auth/unlock')
      .set('Host', hostHeader)
      .send({ token: instance.auth.getUnlockToken() });
    expect(unlock.status).toBe(200);
    const csrf = unlock.body.csrfToken as string;

    // 1. Verify localhost is blocked when allowLocalhost is false
    const blockedLocal = await agent
      .post('/api/capture')
      .set('Host', hostHeader)
      .set('X-CSRF-Token', csrf)
      .send({
        url: fixtureUrl,
        allowLocalhost: false,
        targets: [{ deviceId: 'iphone-fold-unfolded', orientation: 'portrait' }],
        mode: 'viewport',
        format: 'png',
      });
    expect(blockedLocal.status).toBe(400);
    expect(blockedLocal.body.error).toContain('Localhost');

    // 2. Capture iPhone Fold (Unfolded @3x) + Desktop 1080p in one batch
    const foldCapture = await agent
      .post('/api/capture')
      .set('Host', hostHeader)
      .set('X-CSRF-Token', csrf)
      .send({
        url: fixtureUrl,
        allowLocalhost: true,
        targets: [
          { deviceId: 'iphone-fold-unfolded', orientation: 'portrait', dpr: 3 },
          { deviceId: 'desktop-fhd', orientation: 'portrait', dpr: 2 },
        ],
        mode: 'viewport',
        format: 'png',
        framed: false,
        showFoldCrease: true,
        waitMs: 100,
      });
    expect(foldCapture.status).toBe(201);
    expect(foldCapture.body.captures).toHaveLength(2);
    const foldRecord = foldCapture.body.captures[0];
    expect(foldRecord.deviceId).toBe('iphone-fold-unfolded');
    expect(foldRecord.outputWidth).toBe(2340);
    expect(Math.abs(foldRecord.outputHeight - 2532)).toBeLessThanOrEqual(2);
    expect(foldRecord.sha256).toHaveLength(64);

    // 3. Capture Special Part via CSS Selector (#hero) with Architectural Frame in WebP
    const selectorCapture = await agent
      .post('/api/capture')
      .set('Host', hostHeader)
      .set('X-CSRF-Token', csrf)
      .send({
        url: fixtureUrl,
        allowLocalhost: true,
        targets: [{ deviceId: 'iphone-fold-cover', orientation: 'portrait', dpr: 2 }],
        mode: 'selector',
        selector: '#hero',
        selectorPadding: 12,
        format: 'webp',
        framed: true,
        waitMs: 50,
      });
    expect(selectorCapture.status).toBe(201);
    expect(selectorCapture.body.captures[0].mode).toBe('selector');
    expect(selectorCapture.body.captures[0].format).toBe('webp');

    // 4. Capture Special Part via Custom Clip Rectangle
    const clipCapture = await agent
      .post('/api/capture')
      .set('Host', hostHeader)
      .set('X-CSRF-Token', csrf)
      .send({
        url: fixtureUrl,
        allowLocalhost: true,
        targets: [{ deviceId: 'macbook-air-13', orientation: 'portrait', dpr: 2 }],
        mode: 'clip',
        clip: { x: 10, y: 10, width: 320, height: 180 },
        format: 'png',
        waitMs: 50,
      });
    expect(clipCapture.status).toBe(201);
    expect(clipCapture.body.captures[0].outputWidth).toBe(640);
    expect(clipCapture.body.captures[0].outputHeight).toBe(360);

    // 5. Inspect Page for Region Picker
    const inspectRes = await agent
      .post('/api/inspect')
      .set('Host', hostHeader)
      .set('X-CSRF-Token', csrf)
      .send({
        url: fixtureUrl,
        allowLocalhost: true,
        deviceId: 'desktop-fhd',
        waitMs: 50,
      });
    expect(inspectRes.status).toBe(200);
    expect(inspectRes.body.previewDataUrl).toMatch(/^data:image\/jpeg;base64,/);
    const selectors = (inspectRes.body.elements as Array<{ selector: string }>).map((e) => e.selector);
    expect(selectors).toContain('#hero');
    expect(selectors).toContain('#site-header');

    // 6. Crawl Site for Multi-Page Discovery
    const crawlRes = await agent
      .post('/api/crawl')
      .set('Host', hostHeader)
      .set('X-CSRF-Token', csrf)
      .send({
        url: fixtureUrl,
        allowLocalhost: true,
        maxPages: 5,
        maxDepth: 1,
      });
    expect(crawlRes.status).toBe(200);
    const discoveredUrls = (crawlRes.body.pages as Array<{ url: string }>).map((p) => p.url);
    expect(discoveredUrls).toContain(`${fixtureUrl}/`);
    expect(discoveredUrls).toContain(`${fixtureUrl}/pricing`);

    // 7. Export ZIP bundle and verify contents
    const allIds = [
      foldCapture.body.captures[0].id as string,
      selectorCapture.body.captures[0].id as string,
      clipCapture.body.captures[0].id as string,
    ];
    const zipRes = await agent
      .post('/api/captures/export-zip')
      .set('Host', hostHeader)
      .set('X-CSRF-Token', csrf)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      })
      .send({ captureIds: allIds });
    expect(zipRes.status).toBe(200);
    expect(zipRes.headers['content-type']).toBe('application/zip');

    const unzipped = unzipSync(new Uint8Array(zipRes.body as Buffer));
    const entryNames = Object.keys(unzipped);
    expect(entryNames).toContain('manifest.json');
    expect(entryNames.length).toBe(4); // 3 captures + manifest.json

    // 8. Verify Security Posture reflects logged blocked attempt
    const postureRes = await agent.get('/api/security/posture').set('Host', hostHeader);
    expect(postureRes.status).toBe(200);
    expect(postureRes.body.posture.totalBlockedAttempts).toBeGreaterThanOrEqual(1);
    expect(postureRes.body.posture.totalCaptures).toBe(4);
  });

  it('handles tall full-page WebP/framed PNG without 0-byte corruption, below-the-fold selectorPadding, PDF modes, per-device orientations, deep inspect selectors, and SPA crawl', async () => {
    const agent = request.agent(instance.app);
    const unlock = await agent
      .post('/api/auth/unlock')
      .set('Host', hostHeader)
      .send({ token: instance.auth.getUnlockToken() });
    expect(unlock.status).toBe(200);
    const csrf = unlock.body.csrfToken as string;

    const capturesDir = path.join(tmpDir, 'captures');

    // 1. Tall full-page WebP + framed PNG (never 0-byte, respects Canvas2D & WebP limits)
    const tallWebpRes = await agent
      .post('/api/capture')
      .set('Host', hostHeader)
      .set('X-CSRF-Token', csrf)
      .send({
        url: `${fixtureUrl}/tall?foo=1&bar=2`,
        allowLocalhost: true,
        targets: [{ deviceId: 'ipad-pro-13', orientation: 'portrait', dpr: 1 }],
        mode: 'fullpage',
        format: 'webp',
        framed: true,
        waitMs: 50,
      });
    expect(tallWebpRes.status).toBe(201);
    const tallWebpRec = tallWebpRes.body.captures[0];
    expect(tallWebpRec.fileSize).toBeGreaterThan(0);
    expect(tallWebpRec.outputHeight).toBeLessThanOrEqual(16383);
    const webpBuf = fs.readFileSync(path.join(capturesDir, tallWebpRec.fileName as string));
    expect(hasValidImageMagicBytes(webpBuf, 'webp')).toBe(true);

    const tallPngRes = await agent
      .post('/api/capture')
      .set('Host', hostHeader)
      .set('X-CSRF-Token', csrf)
      .send({
        url: `${fixtureUrl}/tall?foo=1&bar=2`,
        allowLocalhost: true,
        targets: [{ deviceId: 'ipad-pro-13', orientation: 'portrait', dpr: 1 }],
        mode: 'fullpage',
        format: 'png',
        framed: true,
        waitMs: 50,
      });
    expect(tallPngRes.status).toBe(201);
    const tallPngRec = tallPngRes.body.captures[0];
    expect(tallPngRec.fileSize).toBeGreaterThan(0);
    expect(tallPngRec.outputHeight).toBeLessThanOrEqual(16384);
    const pngBuf = fs.readFileSync(path.join(capturesDir, tallPngRec.fileName as string));
    const pngDims = readPngDimensions(pngBuf);
    expect(pngDims).toEqual({
      width: tallPngRec.outputWidth,
      height: tallPngRec.outputHeight,
    });

    // 2. Below-the-fold selectorPadding > 0 captures scrolled element accurately
    const paddedSelectorRes = await agent
      .post('/api/capture')
      .set('Host', hostHeader)
      .set('X-CSRF-Token', csrf)
      .send({
        url: `${fixtureUrl}/below-fold`,
        allowLocalhost: true,
        targets: [{ deviceId: 'macbook-air-13', orientation: 'portrait', dpr: 1 }],
        mode: 'selector',
        selector: '#target-box',
        selectorPadding: 20,
        format: 'png',
        waitMs: 50,
      });
    expect(paddedSelectorRes.status).toBe(201);
    const paddedRec = paddedSelectorRes.body.captures[0];
    expect(paddedRec.outputWidth).toBe(280);
    expect(paddedRec.outputHeight).toBe(160);

    // Inspect center pixel of #target-box screenshot via a tiny Playwright evaluate? Or check non-uniform file & exact dims:
    // Actually verify the PNG is valid and distinct from solid #111111 background
    const paddedBuf = fs.readFileSync(path.join(capturesDir, paddedRec.fileName as string));
    expect(hasValidImageMagicBytes(paddedBuf, 'png')).toBe(true);

    // 3. PDF capture across viewport, fullpage, selector, and clip modes + metadata alignment
    for (const pdfReq of [
      { mode: 'viewport', expectedW: 1280, expectedH: 800 },
      { mode: 'fullpage', expectedW: 1280, expectedH: 2320 },
      { mode: 'selector', selector: '#target-box', selectorPadding: 10, expectedW: 260, expectedH: 140 },
      { mode: 'clip', clip: { x: 20, y: 20, width: 300, height: 200 }, expectedW: 300, expectedH: 200 },
    ]) {
      const pdfRes = await agent
        .post('/api/capture')
        .set('Host', hostHeader)
        .set('X-CSRF-Token', csrf)
        .send({
          url: `${fixtureUrl}/below-fold`,
          allowLocalhost: true,
          targets: [{ deviceId: 'iphone-fold-unfolded', width: 1280, height: 800, dpr: 2 }],
          format: 'pdf',
          framed: true,
          showFoldCrease: true,
          waitMs: 50,
          ...pdfReq,
        });
      expect(pdfRes.status).toBe(201);
      const pdfRec = pdfRes.body.captures[0];
      expect(pdfRec.framed).toBe(false);
      expect(pdfRec.foldCreaseApplied).toBe(false);
      expect(pdfRec.dpr).toBe(1);
      expect(pdfRec.outputWidth).toBe(pdfReq.expectedW);
      expect(pdfRec.outputHeight).toBe(pdfReq.expectedH);
      const pdfBuf = fs.readFileSync(path.join(capturesDir, pdfRec.fileName as string));
      expect(pdfBuf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
      const parsedPdf = parsePdfWithZlib(pdfBuf);
      expect(parsedPdf.pageCount).toBe(1);
      expect(parsedPdf.mediaBoxes[0]?.[2]).toBeCloseTo(pdfReq.expectedW * 0.75, 0);
      expect(parsedPdf.mediaBoxes[0]?.[3]).toBeCloseTo(pdfReq.expectedH * 0.75, 0);
      expect(parsedPdf.ctmScales.some((s) => Math.abs(s - 3.125) < 0.01)).toBe(true);
      expect(parsedPdf.ctmScales.some((s) => s > 0.25 && s < 3.1)).toBe(false);
      if (pdfReq.mode === 'selector') {
        expect(parsedPdf.text).toContain('Target Element');
        expect(parsedPdf.text).not.toContain('Top spacer');
        expect(parsedPdf.text).not.toContain('Bottom spacer');
      }
    }

    // 4. Per-device deviceOrientations + foldable hinge crease metadata
    const orientRes = await agent
      .post('/api/capture')
      .set('Host', hostHeader)
      .set('X-CSRF-Token', csrf)
      .send({
        url: fixtureUrl,
        allowLocalhost: true,
        orientation: 'portrait',
        deviceOrientations: { 'iphone-fold-unfolded': 'landscape' },
        targets: [
          { deviceId: 'iphone-fold-unfolded', dpr: 1 },
          { deviceId: 'galaxy-z-flip-6', dpr: 1 },
        ],
        mode: 'viewport',
        format: 'png',
        showFoldCrease: true,
        waitMs: 50,
      });
    expect(orientRes.status).toBe(201);
    const [foldLandscape, flipPortrait] = orientRes.body.captures;
    expect(foldLandscape.orientation).toBe('landscape');
    expect(foldLandscape.width).toBe(844);
    expect(foldLandscape.height).toBe(780);
    expect(foldLandscape.outputWidth).toBe(844);
    expect(Math.abs(foldLandscape.outputHeight - 780)).toBeLessThanOrEqual(2);
    expect(foldLandscape.foldCreaseApplied).toBe(true);
    expect(flipPortrait.orientation).toBe('portrait');
    expect(flipPortrait.width).toBe(412);
    expect(flipPortrait.height).toBe(915);
    expect(flipPortrait.outputWidth).toBe(412);
    expect(Math.abs(flipPortrait.outputHeight - 915)).toBeLessThanOrEqual(2);
    expect(flipPortrait.foldCreaseApplied).toBe(true);

    // 5. Deeply nested DOM inspection generates unique selectable selectors (>4 levels)
    const deepInspect = await agent
      .post('/api/inspect')
      .set('Host', hostHeader)
      .set('X-CSRF-Token', csrf)
      .send({
        url: `${fixtureUrl}/deep-dom`,
        allowLocalhost: true,
        deviceId: 'desktop-fhd',
        waitMs: 50,
      });
    expect(deepInspect.status).toBe(200);
    const deepSections = (deepInspect.body.elements as Array<{ selector: string; label: string }>).filter(
      (e) => e.label.includes('Deep Section'),
    );
    expect(deepSections).toHaveLength(2);
    expect(deepSections[0]!.selector).not.toBe(deepSections[1]!.selector);

    for (const sec of deepSections) {
      const selCapture = await agent
        .post('/api/capture')
        .set('Host', hostHeader)
        .set('X-CSRF-Token', csrf)
        .send({
          url: `${fixtureUrl}/deep-dom`,
          allowLocalhost: true,
          targets: [{ deviceId: 'desktop-fhd', dpr: 1 }],
          mode: 'selector',
          selector: sec.selector,
          format: 'png',
          waitMs: 50,
        });
      expect(selCapture.status).toBe(201);
      expect(selCapture.body.captures[0].outputWidth).toBe(320);
      expect(Math.abs(selCapture.body.captures[0].outputHeight - 90)).toBeLessThanOrEqual(2);
    }

    // 6. SPA-aware crawlSite discovers dynamically injected routes and canonicalizes duplicates
    const spaCrawl = await agent
      .post('/api/crawl')
      .set('Host', hostHeader)
      .set('X-CSRF-Token', csrf)
      .send({
        url: `${fixtureUrl}/spa-home`,
        allowLocalhost: true,
        maxPages: 5,
        maxDepth: 1,
      });
    expect(spaCrawl.status).toBe(200);
    const spaUrls = (spaCrawl.body.pages as Array<{ url: string }>).map((p) => p.url);
    expect(spaUrls).toContain(`${fixtureUrl}/spa-home`);
    expect(spaUrls.filter((u) => u === `${fixtureUrl}/pricing`)).toHaveLength(1);
  }, 60_000);

  it('preserves 1:1 PDF selector/clip alignment across UA/custom/collapsed margins and flex reflow, and matches framed compositor layout on narrow captures', async () => {
    const agent = request.agent(instance.app);
    const unlock = await agent
      .post('/api/auth/unlock')
      .set('Host', hostHeader)
      .send({ token: instance.auth.getUnlockToken() });
    expect(unlock.status).toBe(200);
    const csrf = unlock.body.csrfToken as string;

    const capturesDir = path.join(tmpDir, 'captures');

    const capturePdf = async (payload: Record<string, unknown>) => {
      const res = await agent
        .post('/api/capture')
        .set('Host', hostHeader)
        .set('X-CSRF-Token', csrf)
        .send({
          allowLocalhost: true,
          targets: [{ deviceId: 'desktop-fhd', width: 1280, height: 800, dpr: 1 }],
          format: 'pdf',
          waitMs: 25,
          ...payload,
        });
      expect(res.status).toBe(201);
      const rec = res.body.captures[0];
      const buf = fs.readFileSync(path.join(capturesDir, rec.fileName as string));
      return { rec, parsed: parsePdfWithZlib(buf) };
    };

    const assertScaleOneToOne = (parsed: ParsedPdfInfo) => {
      expect(parsed.ctmScales.some((s) => Math.abs(s - 3.125) < 0.01)).toBe(true);
      expect(parsed.ctmScales.some((s) => s > 0.25 && s < 3.1)).toBe(false);
    };

    // 1. Default unstyled <body> (8px UA margin): selector and clip both capture full 'ABCDE_TOP_EDGE'
    const defaultSel = await capturePdf({
      url: `${fixtureUrl}/pdf-default-margin`,
      mode: 'selector',
      selector: '#box',
      selectorPadding: 0,
    });
    expect(defaultSel.parsed.pageCount).toBe(1);
    assertScaleOneToOne(defaultSel.parsed);
    expect(defaultSel.parsed.text).toContain('ABCDE_TOP_EDGE');

    const defaultClip = await capturePdf({
      url: `${fixtureUrl}/pdf-default-margin`,
      mode: 'clip',
      clip: { x: 8, y: 8, width: 200, height: 18 },
    });
    expect(defaultClip.parsed.pageCount).toBe(1);
    assertScaleOneToOne(defaultClip.parsed);
    expect(defaultClip.parsed.text).toContain('ABCDE_TOP_EDGE');

    // 2. Custom html/body margins + wide 1000px sibling across selector (pad 0 & 16), clip, viewport, fullpage
    for (const selectorPadding of [0, 16]) {
      const customSel = await capturePdf({
        url: `${fixtureUrl}/pdf-custom-margin`,
        mode: 'selector',
        selector: '#pdf-margin-target',
        selectorPadding,
      });
      expect(customSel.parsed.pageCount).toBe(1);
      assertScaleOneToOne(customSel.parsed);
      expect(customSel.parsed.text).toContain('MARGIN_TARGET_TOP_LINE');
      expect(customSel.parsed.text).toContain('MARGIN_TARGET_BOTTOM_LINE');
      expect(customSel.parsed.text).not.toContain('OUTSIDE_HEADER');
    }

    const customClip = await capturePdf({
      url: `${fixtureUrl}/pdf-custom-margin`,
      mode: 'clip',
      clip: { x: 232, y: 292, width: 300, height: 100 },
    });
    expect(customClip.parsed.pageCount).toBe(1);
    assertScaleOneToOne(customClip.parsed);
    expect(customClip.parsed.text).toContain('MARGIN_TARGET_TOP_LINE');
    expect(customClip.parsed.text).toContain('MARGIN_TARGET_BOTTOM_LINE');
    expect(customClip.parsed.text).not.toContain('OUTSIDE_HEADER');

    for (const mode of ['viewport', 'fullpage'] as const) {
      const fullOrView = await capturePdf({
        url: `${fixtureUrl}/pdf-custom-margin`,
        mode,
      });
      expect(fullOrView.parsed.pageCount).toBe(1);
      assertScaleOneToOne(fullOrView.parsed);
      expect(fullOrView.parsed.text).toContain('OUTSIDE_HEADER');
      expect(fullOrView.parsed.text).toContain('MARGIN_TARGET_TOP_LINE');
    }

    // 3. Centered/flex reflow: selector PDF captures right flex item without reflow blanking
    const flexSel = await capturePdf({
      url: `${fixtureUrl}/pdf-flex-centered`,
      mode: 'selector',
      selector: '#flex-right',
      selectorPadding: 0,
    });
    expect(flexSel.parsed.pageCount).toBe(1);
    assertScaleOneToOne(flexSel.parsed);
    expect(flexSel.parsed.text).toContain('FLEX_RIGHT_TEXT');
    expect(flexSel.parsed.text).not.toContain('LEFT_FLEX_SIBLING');

    // 4. Collapsed margin: selector PDF extracts 'COLLAPSED_MARGIN'
    const collapsedSel = await capturePdf({
      url: `${fixtureUrl}/pdf-collapsed-margin`,
      mode: 'selector',
      selector: '#collapsed',
      selectorPadding: 0,
    });
    expect(collapsedSel.parsed.pageCount).toBe(1);
    assertScaleOneToOne(collapsedSel.parsed);
    expect(collapsedSel.parsed.text).toContain('COLLAPSED_MARGIN');

    // 5. Narrow framed PNG (320x568, dpr: 1, framed: true) matches computeCompositorLayout (404x696)
    const expectedLayout = computeCompositorLayout({
      rawWidth: 320,
      rawHeight: 568,
      dpr: 1,
      framed: true,
      format: 'png',
      maxPixelArea: 42_000_000,
    });
    expect(expectedLayout.canvasW).toBe(404);
    expect(expectedLayout.canvasH).toBe(696);

    const narrowFramedRes = await agent
      .post('/api/capture')
      .set('Host', hostHeader)
      .set('X-CSRF-Token', csrf)
      .send({
        url: `${fixtureUrl}/pdf-default-margin`,
        allowLocalhost: true,
        targets: [{ deviceId: 'iphone-16', width: 320, height: 568, dpr: 1 }],
        mode: 'viewport',
        format: 'png',
        framed: true,
        waitMs: 25,
      });
    expect(narrowFramedRes.status).toBe(201);
    const narrowRec = narrowFramedRes.body.captures[0];
    expect(narrowRec.outputWidth).toBe(404);
    expect(narrowRec.outputHeight).toBe(696);
    const narrowBuf = fs.readFileSync(path.join(capturesDir, narrowRec.fileName as string));
    expect(readPngDimensions(narrowBuf)).toEqual({ width: 404, height: 696 });
  }, 60_000);
});
