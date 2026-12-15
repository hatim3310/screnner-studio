import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClient, ApiError, api } from '@client/lib/api';
import type { CaptureJobStartResponse, CaptureJobState } from '@client/lib/api';

const ROOT_DIR = path.resolve(__dirname, '../..');

function readText(relPath: string): string {
  return fs.readFileSync(path.join(ROOT_DIR, relPath), 'utf8');
}

function readBytes(relPath: string): Buffer {
  return fs.readFileSync(path.join(ROOT_DIR, relPath));
}

function extractThemeBlock(css: string, selector: string): Record<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  if (!match || !match[1]) {
    throw new Error(`Missing CSS theme block for ${selector}`);
  }
  const tokens: Record<string, string> = {};
  const varRegex = /(--[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,6})\s*;/g;
  let m: RegExpExecArray | null = varRegex.exec(match[1]);
  while (m !== null) {
    if (m[1] && m[2]) {
      tokens[m[1]] = m[2].toLowerCase();
    }
    m = varRegex.exec(match[1]);
  }
  return tokens;
}

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length === 3) {
    const r = Number.parseInt(clean.charAt(0) + clean.charAt(0), 16);
    const g = Number.parseInt(clean.charAt(1) + clean.charAt(1), 16);
    const b = Number.parseInt(clean.charAt(2) + clean.charAt(2), 16);
    return [r, g, b];
  }
  if (clean.length === 6) {
    const r = Number.parseInt(clean.slice(0, 2), 16);
    const g = Number.parseInt(clean.slice(2, 4), 16);
    const b = Number.parseInt(clean.slice(4, 6), 16);
    return [r, g, b];
  }
  throw new Error(`Unsupported hex color: ${hex}`);
}

function relativeLuminance(hex: string): number {
  const [r8, g8, b8] = parseHexRgb(hex);
  const toLinear = (c8: number): number => {
    const s = c8 / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * toLinear(r8) + 0.7152 * toLinear(g8) + 0.0722 * toLinear(b8);
}

function contrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function parsePngDimensions(buf: Buffer): { width: number; height: number } {
  expect(buf.length).toBeGreaterThan(64);
  const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  expect(buf.subarray(0, 8).equals(pngMagic)).toBe(true);
  expect(buf.subarray(12, 16).toString('ascii')).toBe('IHDR');
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

interface DibHeaderInfo {
  biSize: number;
  biWidth: number;
  biHeight: number;
  biPlanes: number;
  biBitCount: number;
  biCompression: number;
  biSizeImage: number;
}

interface IcoEntryInfo {
  width: number;
  height: number;
  bytesInRes: number;
  imageOffset: number;
  payloadType: 'png' | 'dib';
  dibHeader?: DibHeaderInfo;
}

function expectedDibByteLength(size: number): number {
  const andStride = Math.ceil(size / 32) * 4;
  return 40 + size * size * 4 + size * andStride;
}

function parseIcoEntries(buf: Buffer): IcoEntryInfo[] {
  expect(buf.length).toBeGreaterThanOrEqual(6);
  expect(buf.readUInt16LE(0)).toBe(0);
  expect(buf.readUInt16LE(2)).toBe(1);
  const count = buf.readUInt16LE(4);
  expect(count).toBeGreaterThanOrEqual(1);
  const headerEnd = 6 + count * 16;
  expect(buf.length).toBeGreaterThan(headerEnd);

  const entries: IcoEntryInfo[] = [];
  const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  for (let i = 0; i < count; i++) {
    const base = 6 + i * 16;
    const rawW = buf.readUInt8(base);
    const rawH = buf.readUInt8(base + 1);
    const width = rawW === 0 ? 256 : rawW;
    const height = rawH === 0 ? 256 : rawH;
    const bytesInRes = buf.readUInt32LE(base + 8);
    const imageOffset = buf.readUInt32LE(base + 12);

    expect(bytesInRes).toBeGreaterThan(0);
    expect(imageOffset).toBeGreaterThanOrEqual(headerEnd);
    expect(imageOffset + bytesInRes).toBeLessThanOrEqual(buf.length);

    const payload = buf.subarray(imageOffset, imageOffset + bytesInRes);
    if (payload.subarray(0, 8).equals(pngMagic)) {
      const dims = parsePngDimensions(payload);
      expect(dims.width).toBe(width);
      expect(dims.height).toBe(height);
      entries.push({ width, height, bytesInRes, imageOffset, payloadType: 'png' });
    } else {
      expect(payload.length).toBeGreaterThanOrEqual(40);
      const dibHeader: DibHeaderInfo = {
        biSize: payload.readUInt32LE(0),
        biWidth: payload.readInt32LE(4),
        biHeight: payload.readInt32LE(8),
        biPlanes: payload.readUInt16LE(12),
        biBitCount: payload.readUInt16LE(14),
        biCompression: payload.readUInt32LE(16),
        biSizeImage: payload.readUInt32LE(20),
      };
      expect(dibHeader.biSize).toBe(40);
      expect(dibHeader.biWidth).toBe(width);
      expect(dibHeader.biHeight).toBe(height * 2);
      expect(dibHeader.biPlanes).toBe(1);
      expect(dibHeader.biBitCount).toBe(32);
      expect(dibHeader.biCompression).toBe(0);
      expect(dibHeader.biSizeImage).toBe(width * height * 4);
      entries.push({ width, height, bytesInRes, imageOffset, payloadType: 'dib', dibHeader });
    }
  }

  return entries;
}

describe('M2a Suite 1: WCAG 2.1 AA Design System (client/src/index.css)', () => {
  const css = readText('client/src/index.css');
  const requiredTokens = [
    '--bg-base',
    '--bg-surface',
    '--bg-elevated',
    '--bg-hover',
    '--border-subtle',
    '--border-strong',
    '--text-primary',
    '--text-secondary',
    '--text-muted',
    '--accent',
    '--accent-hover',
    '--accent-ink',
    '--status-safe',
    '--status-success',
    '--status-warn',
    '--status-warning',
    '--status-danger',
    '--canvas-grid',
  ] as const;

  const surfaceTokens = ['--bg-base', '--bg-surface', '--bg-elevated', '--bg-hover'] as const;
  const foregroundTokens = [
    '--text-primary',
    '--text-secondary',
    '--text-muted',
    '--accent',
    '--accent-hover',
    '--status-safe',
    '--status-success',
    '--status-warn',
    '--status-warning',
    '--status-danger',
  ] as const;

  it.each(['[data-theme="dark"]', '[data-theme="light"]'])('%s meets >= 4.5:1 AA text contrast and >= 3.0:1 UI border contrast', (selector) => {
    const tokens = extractThemeBlock(css, selector);
    for (const token of requiredTokens) {
      expect(tokens[token], `Missing ${token} in ${selector}`).toMatch(/^#[0-9a-f]{3,6}$/);
    }

    for (const fg of foregroundTokens) {
      for (const bg of surfaceTokens) {
        const fgHex = tokens[fg];
        const bgHex = tokens[bg];
        if (!fgHex || !bgHex) throw new Error(`Missing token ${fg} or ${bg}`);
        const ratio = contrastRatio(fgHex, bgHex);
        expect(ratio, `${selector} ${fg} (${fgHex}) vs ${bg} (${bgHex})`).toBeGreaterThanOrEqual(4.5);
      }
    }

    const accentInk = tokens['--accent-ink'];
    const accent = tokens['--accent'];
    const accentHover = tokens['--accent-hover'];
    const borderStrong = tokens['--border-strong'];
    if (!accentInk || !accent || !accentHover || !borderStrong) {
      throw new Error('Missing accent or border tokens');
    }

    expect(contrastRatio(accentInk, accent)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(accentInk, accentHover)).toBeGreaterThanOrEqual(4.5);

    for (const bg of surfaceTokens) {
      const bgHex = tokens[bg];
      if (!bgHex) throw new Error(`Missing ${bg}`);
      expect(contrastRatio(borderStrong, bgHex), `${selector} --border-strong (${borderStrong}) vs ${bg} (${bgHex})`).toBeGreaterThanOrEqual(3.0);
    }
  });

  it('includes Tailwind v4 base layer, overflow-x clip/hidden, reduced-motion, and layout helpers', () => {
    expect(css).toContain('@import "tailwindcss";');
    expect(css).toContain('@layer base');
    expect(css).toContain('min-height: 100%;');
    expect(css).toContain('overflow-x: hidden;');
    expect(css).toContain('overflow-x: clip;');
    expect(css).toContain('prefers-reduced-motion: reduce');
    expect(css).toContain('scroll-behavior: auto !important;');
    expect(css).toContain('.studio-container');
    expect(css).toContain('.no-scrollbar');
  });
});

describe('M2a Suite 2: Branding, HTML, Manifest & Icon Assets', () => {
  it('configures client/index.html with unified SCRENNER title, metadata, and icon links', () => {
    const html = readText('client/index.html');
    expect(html).toContain('<title>SCRENNER — Responsive Web Capture Studio</title>');
    expect(html).toContain('href="/manifest.webmanifest"');
    expect(html).toContain('href="/favicon.ico"');
    expect(html).toContain('href="/icon.svg"');
    expect(html).toContain('href="/icon-192.png"');
    expect(html).toContain('href="/apple-touch-icon.png"');
    expect(html).not.toMatch(/\p{Extended_Pictographic}/u);
    expect(html).not.toMatch(/Batch\s+Screener/i);
    expect(html).not.toContain('.bat');
    expect(html).not.toContain('session.token');
  });

  it('configures manifest.webmanifest with separate any/maskable entries and valid icon files', () => {
    const raw = readText('client/public/manifest.webmanifest');
    const manifest = JSON.parse(raw) as {
      name: string;
      short_name: string;
      icons: Array<{ src: string; sizes: string; type: string; purpose?: string }>;
    };

    expect(manifest.name).toContain('SCRENNER');
    expect(manifest.short_name).toBe('SCRENNER');
    expect(manifest.icons.some((icon) => icon.src === '/icon.svg' && icon.purpose === 'any')).toBe(true);
    expect(manifest.icons.some((icon) => icon.src === '/icon-192.png' && icon.sizes === '192x192' && icon.purpose === 'any')).toBe(true);
    expect(manifest.icons.some((icon) => icon.src === '/icon-512.png' && icon.sizes === '512x512' && icon.purpose === 'any')).toBe(true);
    expect(manifest.icons.some((icon) => icon.src === '/icon-512.png' && icon.sizes === '512x512' && icon.purpose === 'maskable')).toBe(true);
    expect(manifest.icons.every((icon) => icon.purpose !== 'any maskable')).toBe(true);

    for (const icon of manifest.icons) {
      const diskPath = path.join(ROOT_DIR, 'client/public', icon.src.replace(/^\//, ''));
      expect(fs.existsSync(diskPath), `Missing manifest icon on disk: ${diskPath}`).toBe(true);
    }

    expect(fs.existsSync(path.join(ROOT_DIR, 'client/public/sw.js'))).toBe(true);
  });

  it('uses identical clean architectural SVG mark in client/public/icon.svg and packaging/icons/icon.svg', () => {
    const publicSvg = readText('client/public/icon.svg');
    const packagingSvg = readText('packaging/icons/icon.svg');

    expect(publicSvg).toBe(packagingSvg);
    expect(publicSvg).toContain('<svg');
    expect(publicSvg).toContain('viewBox="0 0 128 128"');
    expect(publicSvg).not.toMatch(/<linearGradient|<radialGradient|backdrop-filter/i);
    expect(publicSvg).not.toMatch(/\p{Extended_Pictographic}/u);
  });

  it.each([
    ['packaging/icons/icon-16.png', 16],
    ['packaging/icons/icon-32.png', 32],
    ['packaging/icons/icon-48.png', 48],
    ['packaging/icons/icon-64.png', 64],
    ['packaging/icons/icon-128.png', 128],
    ['packaging/icons/icon-256.png', 256],
    ['packaging/icons/icon-512.png', 512],
    ['client/public/icon-192.png', 192],
    ['client/public/icon-512.png', 512],
    ['client/public/apple-touch-icon.png', 180],
  ])('validates PNG IHDR dimensions for %s (%dx%d)', (relPath, expectedSize) => {
    const dims = parsePngDimensions(readBytes(relPath));
    expect(dims).toEqual({ width: expectedSize, height: expectedSize });
  });

  it('validates multi-resolution Windows .ico binaries for packaging/icons/icon.ico and client/public/favicon.ico', () => {
    const packagingEntries = parseIcoEntries(readBytes('packaging/icons/icon.ico'));
    expect(packagingEntries.map((e) => e.width)).toEqual([16, 32, 48, 256]);
    expect(packagingEntries.every((e) => e.width === e.height)).toBe(true);
    for (const entry of packagingEntries) {
      if (entry.width <= 48) {
        expect(entry.payloadType).toBe('dib');
        expect(entry.bytesInRes).toBe(expectedDibByteLength(entry.width));
        expect(entry.dibHeader).toEqual({
          biSize: 40,
          biWidth: entry.width,
          biHeight: entry.width * 2,
          biPlanes: 1,
          biBitCount: 32,
          biCompression: 0,
          biSizeImage: entry.width * entry.width * 4,
        });
      } else {
        expect(entry.payloadType).toBe('png');
      }
    }

    const faviconEntries = parseIcoEntries(readBytes('client/public/favicon.ico'));
    expect(faviconEntries.map((e) => e.width)).toEqual([16, 32, 48]);
    expect(faviconEntries.every((e) => e.width === e.height && e.payloadType === 'dib')).toBe(true);
    for (const entry of faviconEntries) {
      expect(entry.bytesInRes).toBe(expectedDibByteLength(entry.width));
      expect(entry.dibHeader).toEqual({
        biSize: 40,
        biWidth: entry.width,
        biHeight: entry.width * 2,
        biPlanes: 1,
        biBitCount: 32,
        biCompression: 0,
        biSizeImage: entry.width * entry.width * 4,
      });
    }
  });
});

describe('M2a Suite 3: ApiClient Contract & 401 Recovery', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('exports singleton api and instantiable ApiClient', () => {
    expect(api).toBeInstanceOf(ApiClient);
  });

  it('startCaptureJob posts to /api/capture/jobs with CSRF header and deviceOrientations', async () => {
    const startResponse: CaptureJobStartResponse = { jobId: 'job-123', totalSteps: 2 };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(startResponse), {
        status: 202,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const client = new ApiClient();
    client.setCsrfToken('csrf-abc');

    const result = await client.startCaptureJob({
      url: 'https://example.com',
      targets: [{ deviceId: 'iphone-fold-unfolded' }, { deviceId: 'desktop-fhd' }],
      deviceOrientations: { 'iphone-fold-unfolded': 'landscape' },
    });

    expect(result).toEqual(startResponse);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [reqUrl, reqInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(reqUrl).toBe('/api/capture/jobs');
    expect(reqInit.method).toBe('POST');
    expect(reqInit.credentials).toBe('same-origin');
    const headers = new Headers(reqInit.headers);
    expect(headers.get('Content-Type')).toBe('application/json');
    expect(headers.get('X-CSRF-Token')).toBe('csrf-abc');
    expect(JSON.parse(String(reqInit.body))).toMatchObject({
      url: 'https://example.com',
      deviceOrientations: { 'iphone-fold-unfolded': 'landscape' },
    });
  });

  it('getCaptureJob encodes jobId and returns CaptureJobState', async () => {
    const jobState: CaptureJobState = {
      id: 'job/with space',
      status: 'running',
      completedSteps: 1,
      totalSteps: 2,
      currentDeviceId: 'iphone-fold-unfolded',
      currentDeviceName: 'iPhone Fold (Unfolded)',
      currentUrl: 'https://example.com',
      results: [],
      errors: [],
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(jobState), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const client = new ApiClient();
    const result = await client.getCaptureJob('job/with space');
    expect(result).toEqual(jobState);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/capture/jobs/job%2Fwith%20space');
  });

  it('cancelCaptureJob sends DELETE with CSRF header and returns cancelled state', async () => {
    const cancelled = {
      ok: true,
      id: 'job-9',
      status: 'cancelled',
      completedSteps: 1,
      totalSteps: 3,
      results: [],
      errors: [],
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(cancelled), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const client = new ApiClient();
    client.setCsrfToken('csrf-cancel');
    const result = await client.cancelCaptureJob('job-9');

    expect(result.ok).toBe(true);
    expect(result.status).toBe('cancelled');
    const [reqUrl, reqInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(reqUrl).toBe('/api/capture/jobs/job-9');
    expect(reqInit.method).toBe('DELETE');
    expect(new Headers(reqInit.headers).get('X-CSRF-Token')).toBe('csrf-cancel');
  });

  it('capture forwards deviceOrientations in POST /api/capture', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ captures: [], errors: [] }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const client = new ApiClient();
    client.setCsrfToken('csrf-cap');
    await client.capture({
      url: 'https://example.com',
      allowLocalhost: false,
      targets: [{ deviceId: 'iphone-fold-unfolded' }],
      mode: 'viewport',
      format: 'png',
      quality: 95,
      deviceOrientations: { 'iphone-fold-unfolded': 'landscape' },
      colorScheme: 'light',
      reducedMotion: false,
      blockTrackers: true,
      framed: false,
      showFoldCrease: true,
      selectorPadding: 0,
      waitMs: 600,
      hideScrollbars: true,
    });

    const [, reqInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(reqInit.body))).toMatchObject({
      deviceOrientations: { 'iphone-fold-unfolded': 'landscape' },
    });
  });

  it('listCaptures builds query string with limit/offset/search/category and returns total', async () => {
    const payload = { captures: [], total: 42, limit: 20, offset: 0 };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const client = new ApiClient();
    const res1 = await client.listCaptures({
      category: 'foldable',
      search: 'example',
      limit: 20,
      offset: 0,
    });
    expect(res1).toEqual(payload);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/captures?category=foldable&search=example&limit=20&offset=0');

    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    await client.listCaptures({ category: 'all', limit: 60 });
    expect(fetchMock.mock.calls[1]?.[0]).toBe('/api/captures?limit=60');
  });

  it('triggers unauthorizedHandler on 401 for protected endpoints and exportZip, clearing csrfToken', async () => {
    const fetchMock = vi.fn().mockImplementation(async () =>
      new Response(
        JSON.stringify({
          error: 'Session locked. Please authenticate with your local SCRENNER session token.',
          code: 'AUTH_REQUIRED',
        }),
        { status: 401, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const client = new ApiClient();
    client.setCsrfToken('active-csrf');
    const unauthorizedHandler = vi.fn();
    client.setUnauthorizedHandler(unauthorizedHandler);

    await expect(client.listCaptures()).rejects.toMatchObject({
      name: 'ApiError',
      status: 401,
      code: 'AUTH_REQUIRED',
    });
    expect(unauthorizedHandler).toHaveBeenCalledTimes(1);
    expect(unauthorizedHandler).toHaveBeenCalledWith(
      'Session locked. Please authenticate with your local SCRENNER session token.',
      'AUTH_REQUIRED',
    );

    // Verify csrfToken was cleared after 401
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ captures: [], errors: [] }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    await client.startCaptureJob({
      url: 'https://example.com',
      targets: [{ deviceId: 'desktop-fhd' }],
    });
    const postInit = fetchMock.mock.calls[1]?.[1] as RequestInit;
    expect(new Headers(postInit.headers).get('X-CSRF-Token')).toBeNull();

    // Verify exportZip also fires unauthorizedHandler on 401
    await expect(client.exportZip(['550e8400-e29b-41d4-a716-446655440000'])).rejects.toBeInstanceOf(ApiError);
    expect(unauthorizedHandler).toHaveBeenCalledTimes(2);

    // Verify clearing handler stops further notifications
    client.setUnauthorizedHandler(null);
    await expect(client.getSecurityPosture()).rejects.toBeInstanceOf(ApiError);
    expect(unauthorizedHandler).toHaveBeenCalledTimes(2);
  });

  it('does NOT trigger unauthorizedHandler for /api/auth/unlock 401 or non-401 errors', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'Invalid local session token.' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ error: 'Cloud metadata blocked', code: 'SSRF_METADATA_BLOCKED' }),
          { status: 400, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    const client = new ApiClient();
    const unauthorizedHandler = vi.fn();
    client.setUnauthorizedHandler(unauthorizedHandler);

    try {
      await client.unlock('bad-token');
      expect.unreachable('Expected unlock to reject');
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect(err).toBeInstanceOf(Error);
      expect((err as ApiError).status).toBe(401);
      expect((err as ApiError).message).toBe('Invalid local session token.');
    }

    try {
      await client.startCaptureJob({
        url: 'http://169.254.169.254',
        targets: [{ deviceId: 'desktop-fhd' }],
      });
      expect.unreachable('Expected startCaptureJob to reject');
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).status).toBe(400);
      expect((err as ApiError).code).toBe('SSRF_METADATA_BLOCKED');
    }

    expect(unauthorizedHandler).not.toHaveBeenCalled();
  });
});
