import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { findPresetById } from '../../shared/devices.js';
import { CaptureJobRequestSchema, CaptureRequestSchema } from '../../shared/schemas.js';
import { ScrennerDatabase } from '../../server/db/database.js';
import {
  MAX_CANVAS_SIDE_PX,
  MAX_WEBP_SIDE_PX,
  computeCompositorLayout,
  hasValidImageMagicBytes,
  readPngDimensions,
  resolveEffectiveFoldConfig,
  resolveEffectiveOrientation,
  sanitizeCanvasLabel,
} from '../../server/engine/compositor.js';
import {
  MAX_PDF_SINGLE_PAGE_PX,
  canonicalizeCrawlUrl,
  clampClipRectToDocument,
  computeSelectorClipRect,
  resolvePdfPagePlan,
} from '../../server/engine/regionAndCrawl.js';

describe('Compositor Layout, Orientation & Hinge Rotation, Region Clipping, PDF Plan, and Crawler Normalization', () => {
  it('clamps tall full-page compositor layouts to Canvas2D and WebP side/area limits preserving aspect ratio', () => {
    const maxPixelArea = 42_000_000;

    const tallPng = computeCompositorLayout({
      rawWidth: 2340,
      rawHeight: 24000,
      dpr: 3,
      framed: true,
      format: 'png',
      maxPixelArea,
    });
    expect(tallPng.canvasW).toBeLessThanOrEqual(MAX_CANVAS_SIDE_PX);
    expect(tallPng.canvasH).toBeLessThanOrEqual(MAX_CANVAS_SIDE_PX);
    expect(tallPng.canvasW * tallPng.canvasH).toBeLessThanOrEqual(maxPixelArea);
    expect(tallPng.scale).toBeLessThan(1);
    expect(tallPng.drawW / tallPng.drawH).toBeCloseTo(2340 / 24000, 2);

    const tallWebp = computeCompositorLayout({
      rawWidth: 2340,
      rawHeight: 24000,
      dpr: 3,
      framed: false,
      format: 'webp',
      maxPixelArea,
    });
    expect(tallWebp.canvasW).toBeLessThanOrEqual(MAX_WEBP_SIDE_PX);
    expect(tallWebp.canvasH).toBeLessThanOrEqual(MAX_WEBP_SIDE_PX);
    expect(tallWebp.canvasW * tallWebp.canvasH).toBeLessThanOrEqual(maxPixelArea);

    const normal = computeCompositorLayout({
      rawWidth: 1560,
      rawHeight: 1688,
      dpr: 2,
      framed: false,
      format: 'webp',
      maxPixelArea,
    });
    expect(normal.scale).toBe(1);
    expect(normal.canvasW).toBe(1560);
    expect(normal.canvasH).toBe(1688);

    const narrowFramed = computeCompositorLayout({
      rawWidth: 320,
      rawHeight: 568,
      dpr: 1,
      framed: true,
      format: 'png',
      maxPixelArea,
    });
    expect(narrowFramed).toEqual({
      drawW: 320,
      drawH: 568,
      pad: 40,
      topBar: 44,
      borderWidth: 2,
      canvasW: 404,
      canvasH: 696,
      scale: 1,
    });
  });

  it('validates PNG dimensions, magic bytes, and keeps canvas label text unescaped', () => {
    expect(readPngDimensions(Buffer.alloc(0))).toBeNull();
    expect(readPngDimensions(Buffer.from('not-a-png'))).toBeNull();

    const fakePng = Buffer.alloc(24);
    fakePng.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    fakePng.writeUInt32BE(1280, 16);
    fakePng.writeUInt32BE(720, 20);
    expect(readPngDimensions(fakePng)).toEqual({ width: 1280, height: 720 });
    expect(hasValidImageMagicBytes(fakePng, 'png')).toBe(true);
    expect(hasValidImageMagicBytes(Buffer.alloc(0), 'webp')).toBe(false);
    expect(hasValidImageMagicBytes(Buffer.from([0xff, 0xd8, 0xff, 0xe0]), 'jpeg')).toBe(true);
    expect(hasValidImageMagicBytes(Buffer.from('RIFF\x00\x00\x00\x00WEBP'), 'webp')).toBe(true);

    const label = sanitizeCanvasLabel('iPad Pro 13" · 1024x1366 @2x\nhttps://example.com/?a=1&b=2');
    expect(label).toContain('iPad Pro 13"');
    expect(label).toContain('&b=2');
    expect(label).not.toContain('&quot;');
    expect(label).not.toContain('&amp;');
    expect(label).not.toContain('\n');
  });

  it('resolves per-device orientations with precedence and rotates foldable hinge config on landscape', () => {
    const orientation = resolveEffectiveOrientation(
      {
        orientation: 'portrait',
        deviceOrientations: { 'iphone-fold-unfolded': 'landscape' },
      },
      { deviceId: 'iphone-fold-unfolded', orientation: 'portrait' },
    );
    expect(orientation).toBe('landscape');

    // Ignores inherited prototype properties
    expect(
      resolveEffectiveOrientation(
        {
          orientation: 'portrait',
          deviceOrientations: { 'iphone-16': 'landscape' },
        },
        { deviceId: 'toString' },
      ),
    ).toBe('portrait');

    const iphoneFold = findPresetById('iphone-fold-unfolded')!;
    expect(
      resolveEffectiveFoldConfig(iphoneFold.foldConfig, iphoneFold.width, iphoneFold.height, 'landscape'),
    ).toEqual({
      axis: 'horizontal',
      foldPositionPercent: 50,
      state: 'unfolded',
      hingeWidthPx: 12,
    });

    const zFlip = findPresetById('galaxy-z-flip-6')!;
    expect(
      resolveEffectiveFoldConfig(zFlip.foldConfig, zFlip.width, zFlip.height, 'landscape'),
    ).toEqual({
      axis: 'vertical',
      foldPositionPercent: 50,
      state: 'unfolded',
      hingeWidthPx: 12,
    });

    // Asymmetric hinge position mirrors 100 - p on horizontal -> vertical rotation
    expect(
      resolveEffectiveFoldConfig(
        { axis: 'horizontal', foldPositionPercent: 30, state: 'unfolded', hingeWidthPx: 12 },
        412,
        915,
        'landscape',
      ),
    ).toEqual({
      axis: 'vertical',
      foldPositionPercent: 70,
      state: 'unfolded',
      hingeWidthPx: 12,
    });

    const pixelFold = findPresetById('pixel-9-pro-fold')!;
    expect(
      resolveEffectiveFoldConfig(pixelFold.foldConfig, pixelFold.width, pixelFold.height, 'landscape')?.axis,
    ).toBe('horizontal');

    // Naturally landscape desktop stays unchanged
    const desktop = findPresetById('desktop-fhd')!;
    expect(
      resolveEffectiveFoldConfig(desktop.foldConfig, desktop.width, desktop.height, 'landscape'),
    ).toBeUndefined();
  });

  it('computes scroll-adjusted and document-clamped selector clip rectangles', () => {
    const belowFold = computeSelectorClipRect(
      { x: 20, y: 150, width: 300, height: 200 },
      { scrollX: 0, scrollY: 1400, docWidth: 1200, docHeight: 3000 },
      16,
    );
    expect(belowFold).toEqual({ x: 4, y: 1534, width: 332, height: 232 });

    const edgeClamped = computeSelectorClipRect(
      { x: 5, y: 8, width: 1190, height: 2990 },
      { scrollX: 0, scrollY: 0, docWidth: 1200, docHeight: 3000 },
      24,
    );
    expect(edgeClamped).toEqual({ x: 0, y: 0, width: 1200, height: 3000 });

    const boundedClip = clampClipRectToDocument(
      { x: 1100, y: 2900, width: 300, height: 400 },
      1200,
      3000,
    );
    expect(boundedClip).toEqual({ x: 1100, y: 2900, width: 100, height: 100 });
  });

  it('resolves PDF page plans across viewport, fullpage (short & >19200px paginated), selector, and clip modes', () => {
    expect(
      resolvePdfPagePlan({
        mode: 'viewport',
        viewportWidth: 1280,
        viewportHeight: 800,
        docWidth: 1280,
        docHeight: 4500,
      }),
    ).toEqual({
      widthPx: 1280,
      heightPx: 800,
      paginated: false,
      pageRanges: '1',
      isolateSelector: false,
      outputWidth: 1280,
      outputHeight: 800,
    });

    expect(
      resolvePdfPagePlan({
        mode: 'fullpage',
        viewportWidth: 1280,
        viewportHeight: 800,
        docWidth: 1280,
        docHeight: 4500,
      }),
    ).toEqual({
      widthPx: 1280,
      heightPx: 4500,
      paginated: false,
      pageRanges: '1',
      isolateSelector: false,
      outputWidth: 1280,
      outputHeight: 4500,
    });

    expect(
      resolvePdfPagePlan({
        mode: 'fullpage',
        viewportWidth: 1280,
        viewportHeight: 800,
        docWidth: 1280,
        docHeight: MAX_PDF_SINGLE_PAGE_PX + 500,
      }),
    ).toEqual({
      widthPx: 1280,
      heightPx: 800,
      paginated: true,
      isolateSelector: false,
      outputWidth: 1280,
      outputHeight: 800,
    });

    expect(
      resolvePdfPagePlan({
        mode: 'selector',
        viewportWidth: 1280,
        viewportHeight: 800,
        docWidth: 1280,
        docHeight: 4500,
        selectorClip: { x: 40, y: 600, width: 500, height: 320 },
      }),
    ).toEqual({
      widthPx: 500,
      heightPx: 320,
      paginated: false,
      pageRanges: '1',
      cropRect: { x: 40, y: 600, width: 500, height: 320 },
      isolateSelector: true,
      outputWidth: 500,
      outputHeight: 320,
    });

    expect(
      resolvePdfPagePlan({
        mode: 'clip',
        viewportWidth: 1280,
        viewportHeight: 800,
        docWidth: 1280,
        docHeight: 4500,
        clip: { x: 100, y: 200, width: 640, height: 480 },
      }),
    ).toEqual({
      widthPx: 640,
      heightPx: 480,
      paginated: false,
      pageRanges: '1',
      cropRect: { x: 100, y: 200, width: 640, height: 480 },
      isolateSelector: false,
      outputWidth: 640,
      outputHeight: 480,
    });
  });

  it('canonicalizes crawl URLs consistently while preserving root slash and query strings', () => {
    expect(canonicalizeCrawlUrl('http://127.0.0.1:4198')).toBe('http://127.0.0.1:4198/');
    expect(canonicalizeCrawlUrl('http://127.0.0.1:4198/#top')).toBe('http://127.0.0.1:4198/');
    expect(canonicalizeCrawlUrl('http://127.0.0.1:4198/pricing/')).toBe('http://127.0.0.1:4198/pricing');
    expect(canonicalizeCrawlUrl('http://127.0.0.1:4198/pricing#tier')).toBe('http://127.0.0.1:4198/pricing');
    expect(canonicalizeCrawlUrl('http://127.0.0.1:4198/docs/?page=2#sec')).toBe(
      'http://127.0.0.1:4198/docs?page=2',
    );
    expect(canonicalizeCrawlUrl('javascript:alert(1)')).toBeNull();
  });

  it('validates CaptureRequestSchema deviceOrientations, selector length, and prototype pollution guards', () => {
    const parsed = CaptureRequestSchema.parse({
      url: 'https://example.com',
      targets: [{ deviceId: 'iphone-fold-unfolded' }],
      deviceOrientations: { 'iphone-fold-unfolded': 'landscape' },
      selector: 'body > main > section:nth-of-type(2) > '.repeat(15) + 'div',
    });
    expect(parsed.orientation).toBe('portrait');
    expect(parsed.targets[0]?.orientation).toBeUndefined();
    expect(parsed.deviceOrientations?.['iphone-fold-unfolded']).toBe('landscape');

    const protoInput = JSON.parse(
      '{"url":"https://example.com","targets":[{"deviceId":"iphone-16"}],"deviceOrientations":{"__proto__":"landscape"}}',
    );
    expect(CaptureRequestSchema.safeParse(protoInput).success).toBe(false);
    expect(
      CaptureRequestSchema.safeParse({
        url: 'https://example.com',
        targets: [{ deviceId: 'iphone-16' }],
        deviceOrientations: { constructor: 'landscape' },
      }).success,
    ).toBe(false);

    expect(
      CaptureJobRequestSchema.safeParse({
        targets: [{ deviceId: 'iphone-16' }],
      }).success,
    ).toBe(false);
    expect(
      CaptureJobRequestSchema.safeParse({
        urls: ['https://example.com', 'https://example.com/pricing'],
        targets: [{ deviceId: 'iphone-16' }],
      }).success,
    ).toBe(true);
  });

  it('idempotently migrates legacy captures table missing fold_crease_applied', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'screnner-migrate-test-'));
    const dbPath = path.join(tmpDir, 'legacy.db');
    try {
      const legacy = new DatabaseSync(dbPath);
      legacy.exec(`
        CREATE TABLE captures (
          id TEXT PRIMARY KEY NOT NULL,
          url TEXT NOT NULL,
          normalized_url TEXT NOT NULL,
          page_title TEXT NOT NULL DEFAULT '',
          device_id TEXT NOT NULL,
          device_name TEXT NOT NULL,
          category TEXT NOT NULL,
          width INTEGER NOT NULL,
          height INTEGER NOT NULL,
          output_width INTEGER NOT NULL,
          output_height INTEGER NOT NULL,
          dpr REAL NOT NULL,
          orientation TEXT NOT NULL,
          mode TEXT NOT NULL,
          format TEXT NOT NULL,
          selector TEXT,
          clip_json TEXT,
          framed INTEGER NOT NULL DEFAULT 0,
          file_name TEXT NOT NULL UNIQUE,
          file_size INTEGER NOT NULL,
          sha256 TEXT NOT NULL,
          duration_ms INTEGER NOT NULL,
          created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        );
      `);
      legacy.close();

      const db = new ScrennerDatabase(dbPath);
      const inserted = db.insertCapture({
        id: '11111111-1111-4111-8111-111111111111',
        url: 'https://example.com',
        normalizedUrl: 'https://example.com/',
        pageTitle: 'Example',
        deviceId: 'iphone-fold-unfolded',
        deviceName: 'iPhone Fold (Unfolded)',
        category: 'foldable',
        width: 780,
        height: 844,
        outputWidth: 2340,
        outputHeight: 2532,
        dpr: 3,
        orientation: 'portrait',
        mode: 'viewport',
        format: 'png',
        selector: null,
        clipJson: null,
        framed: false,
        foldCreaseApplied: true,
        fileName: '11111111-1111-4111-8111-111111111111.png',
        fileSize: 1234,
        sha256: 'a'.repeat(64),
        durationMs: 42,
      });
      expect(inserted.foldCreaseApplied).toBe(true);
      db.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
