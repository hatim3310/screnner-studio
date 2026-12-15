import type { Browser, BrowserContext, Page } from 'playwright';
import type { DevicePreset, FoldConfig } from '../../shared/devices.js';
import type { CaptureDeviceTarget, CaptureRequest, Orientation } from '../../shared/schemas.js';

export const MAX_CANVAS_SIDE_PX = 16_384;
export const MAX_WEBP_SIDE_PX = 16_383;

export type RasterFormat = 'png' | 'webp' | 'jpeg';

export interface CompositorLayout {
  drawW: number;
  drawH: number;
  pad: number;
  topBar: number;
  borderWidth: number;
  canvasW: number;
  canvasH: number;
  scale: number;
}

export interface CompositorRenderOptions {
  rawPngBuffer: Buffer;
  format: RasterFormat;
  quality: number;
  framed: boolean;
  showFoldCrease: boolean;
  device: DevicePreset;
  effectiveFoldConfig?: FoldConfig;
  displayUrl: string;
  viewportWidth: number;
  viewportHeight: number;
  dpr: number;
  signal?: AbortSignal;
}

export interface CompositorRenderResult {
  buffer: Buffer;
  outputWidth: number;
  outputHeight: number;
}

export function readPngDimensions(buffer: Buffer): { width: number; height: number } | null {
  if (buffer.length < 24) return null;
  if (
    buffer[0] !== 0x89 ||
    buffer[1] !== 0x50 ||
    buffer[2] !== 0x4e ||
    buffer[3] !== 0x47 ||
    buffer[4] !== 0x0d ||
    buffer[5] !== 0x0a ||
    buffer[6] !== 0x1a ||
    buffer[7] !== 0x0a
  ) {
    return null;
  }
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  if (width < 1 || height < 1) return null;
  return { width, height };
}

export function hasValidImageMagicBytes(buffer: Buffer, format: RasterFormat): boolean {
  if (buffer.byteLength === 0) return false;
  if (format === 'png') {
    return readPngDimensions(buffer) !== null;
  }
  if (format === 'jpeg') {
    return buffer.byteLength >= 4 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  return (
    buffer.byteLength >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  );
}

export function sanitizeCanvasLabel(input: string): string {
  return input.replace(/[\r\n\t]+/g, ' ');
}

export function resolveEffectiveOrientation(
  request: Pick<CaptureRequest, 'orientation' | 'deviceOrientations'>,
  target: Pick<CaptureDeviceTarget, 'deviceId' | 'orientation'>,
): Orientation {
  const perDevice =
    request.deviceOrientations && Object.hasOwn(request.deviceOrientations, target.deviceId)
      ? request.deviceOrientations[target.deviceId]
      : undefined;
  return perDevice ?? target.orientation ?? request.orientation ?? 'portrait';
}

export function resolveEffectiveFoldConfig(
  foldConfig: FoldConfig | undefined,
  baseWidth: number,
  baseHeight: number,
  effectiveOrientation: Orientation,
): FoldConfig | undefined {
  if (!foldConfig) return undefined;
  const isRotated90 = effectiveOrientation === 'landscape' && baseWidth <= baseHeight;
  if (!isRotated90) {
    return { ...foldConfig };
  }
  const clampPercent = (p: number) => Math.min(100, Math.max(0, p));
  if (foldConfig.axis === 'vertical') {
    return {
      ...foldConfig,
      axis: 'horizontal',
      foldPositionPercent: clampPercent(foldConfig.foldPositionPercent),
    };
  }
  return {
    ...foldConfig,
    axis: 'vertical',
    foldPositionPercent: clampPercent(100 - foldConfig.foldPositionPercent),
  };
}

function computeFrameMetrics(
  w: number,
  h: number,
  dpr: number,
  framed: boolean,
): { pad: number; topBar: number; borderWidth: number; canvasW: number; canvasH: number } {
  const pad = framed ? Math.max(40, Math.round(Math.min(w, h) * 0.04)) : 0;
  const topBar = framed ? Math.max(44, Math.round(w * 0.025)) : 0;
  const borderWidth = framed ? Math.max(2, Math.round(dpr)) : 0;
  return {
    pad,
    topBar,
    borderWidth,
    canvasW: w + pad * 2 + borderWidth * 2,
    canvasH: h + pad * 2 + topBar + borderWidth * 2,
  };
}

export function computeCompositorLayout(params: {
  rawWidth: number;
  rawHeight: number;
  dpr: number;
  framed: boolean;
  format: RasterFormat;
  maxPixelArea: number;
}): CompositorLayout {
  const rawW = Math.max(1, Math.round(params.rawWidth));
  const rawH = Math.max(1, Math.round(params.rawHeight));
  const maxSide = params.format === 'webp' ? MAX_WEBP_SIDE_PX : MAX_CANVAS_SIDE_PX;
  const maxArea = Math.max(25_000, params.maxPixelArea);

  const initial = computeFrameMetrics(rawW, rawH, params.dpr, params.framed);
  const sideScale = Math.min(1, maxSide / initial.canvasW, maxSide / initial.canvasH);
  const areaScale =
    initial.canvasW * initial.canvasH > maxArea
      ? Math.sqrt(maxArea / (initial.canvasW * initial.canvasH))
      : 1;
  const initialScale = Math.min(sideScale, areaScale);

  let drawW = Math.max(1, Math.floor(rawW * initialScale));
  let drawH = Math.max(1, Math.floor(rawH * initialScale));

  for (let i = 0; i < 4; i += 1) {
    let m = computeFrameMetrics(drawW, drawH, params.dpr, params.framed);
    if (m.canvasW <= maxSide && m.canvasH <= maxSide && m.canvasW * m.canvasH <= maxArea) {
      break;
    }

    if (m.canvasW > maxSide || m.canvasH > maxSide) {
      const availW = Math.max(1, maxSide - m.pad * 2 - m.borderWidth * 2);
      const availH = Math.max(1, maxSide - m.pad * 2 - m.topBar - m.borderWidth * 2);
      const s = Math.min(availW / drawW, availH / drawH);
      drawW = Math.max(1, Math.floor(drawW * s));
      drawH = Math.max(1, Math.floor(drawH * s));
      m = computeFrameMetrics(drawW, drawH, params.dpr, params.framed);
    }

    if (m.canvasW * m.canvasH > maxArea) {
      const s = Math.sqrt((maxArea * 0.99) / (m.canvasW * m.canvasH));
      drawW = Math.max(1, Math.floor(drawW * s));
      drawH = Math.max(1, Math.floor(drawH * s));
    }
  }

  let finalMetrics = computeFrameMetrics(drawW, drawH, params.dpr, params.framed);
  if (finalMetrics.canvasW > maxSide) {
    drawW = Math.max(1, drawW - (finalMetrics.canvasW - maxSide));
    finalMetrics = computeFrameMetrics(drawW, drawH, params.dpr, params.framed);
  }
  if (finalMetrics.canvasH > maxSide) {
    drawH = Math.max(1, drawH - (finalMetrics.canvasH - maxSide));
    finalMetrics = computeFrameMetrics(drawW, drawH, params.dpr, params.framed);
  }

  return {
    drawW,
    drawH,
    pad: finalMetrics.pad,
    topBar: finalMetrics.topBar,
    borderWidth: finalMetrics.borderWidth,
    canvasW: finalMetrics.canvasW,
    canvasH: finalMetrics.canvasH,
    scale: drawW / rawW,
  };
}

function isTargetClosedError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const msg = err.message.toLowerCase();
  return (
    msg.includes('target closed') ||
    msg.includes('target page, context or browser has been closed') ||
    msg.includes('page crashed') ||
    msg.includes('browser has been closed')
  );
}

function throwIfAborted(signal?: AbortSignal): void {
  if (!signal?.aborted) return;
  if (signal.reason instanceof Error) {
    throw signal.reason;
  }
  const err = new Error('Capture operation was cancelled.');
  err.name = 'AbortError';
  throw err;
}

export class SandboxCompositor {
  private composerCtx: BrowserContext | null = null;
  private composerPage: Page | null = null;
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly getBrowser: () => Promise<Browser>,
    private readonly maxCapturePixelArea: number,
  ) {}

  public reset(): void {
    this.composerPage = null;
    this.composerCtx = null;
  }

  public async dispose(): Promise<void> {
    const page = this.composerPage;
    const ctx = this.composerCtx;
    this.reset();
    if (page && !page.isClosed()) {
      await page.close().catch(() => undefined);
    }
    if (ctx) {
      await ctx.close().catch(() => undefined);
    }
  }

  private runSerialized<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private async ensureComposerPage(): Promise<Page> {
    if (this.composerCtx && this.composerPage && !this.composerPage.isClosed()) {
      return this.composerPage;
    }

    await this.dispose();

    const browser = await this.getBrowser();
    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 1,
      javaScriptEnabled: true,
      serviceWorkers: 'block',
      acceptDownloads: false,
      bypassCSP: false,
    });

    ctx.on('close', () => {
      if (this.composerCtx === ctx) {
        this.reset();
      }
    });

    await ctx.routeWebSocket(/.*/, (ws) => {
      void ws.close({ code: 1008, reason: 'Blocked in sandbox' }).catch(() => undefined);
    });
    await ctx.route('**/*', (route) => {
      void route.abort('blockedbyclient').catch(() => undefined);
    });

    const page = await ctx.newPage();
    page.on('crash', () => {
      if (this.composerPage === page) {
        this.reset();
      }
    });
    page.on('close', () => {
      if (this.composerPage === page) {
        this.composerPage = null;
      }
    });

    this.composerCtx = ctx;
    this.composerPage = page;
    return page;
  }

  private async executeInSandbox(
    options: CompositorRenderOptions,
    layout: CompositorLayout,
    needsFoldOverlay: boolean,
  ): Promise<CompositorRenderResult> {
    throwIfAborted(options.signal);

    const mime =
      options.format === 'webp' ? 'image/webp' : options.format === 'jpeg' ? 'image/jpeg' : 'image/png';
    const effectiveFold = options.effectiveFoldConfig ?? options.device.foldConfig;
    const foldAxis = effectiveFold?.axis ?? 'vertical';
    const foldPos = effectiveFold?.foldPositionPercent ?? 50;
    const labelText = sanitizeCanvasLabel(
      `${options.device.name} · ${options.viewportWidth}x${options.viewportHeight} @${options.dpr}x`,
    );
    const urlText = sanitizeCanvasLabel(options.displayUrl).slice(0, 72);
    const dataUrl = `data:image/png;base64,${options.rawPngBuffer.toString('base64')}`;

    const page = await this.ensureComposerPage();
    throwIfAborted(options.signal);

    const evaluated = await page.evaluate(
      async (params) => {
        const img = new Image();
        img.src = params.dataUrl;
        await img.decode();

        const attempts = [1, 0.5, 0.25];
        let lastWidth = params.canvasW;
        let lastHeight = params.canvasH;

        try {
          for (const factor of attempts) {
            const drawW = Math.max(1, Math.floor(params.drawW * factor));
            const drawH = Math.max(1, Math.floor(params.drawH * factor));
            const pad = params.framed
              ? factor === 1
                ? params.pad
                : Math.max(20, Math.round(params.pad * factor))
              : 0;
            const topBar = params.framed
              ? factor === 1
                ? params.topBar
                : Math.max(24, Math.round(params.topBar * factor))
              : 0;
            const borderWidth = params.framed
              ? factor === 1
                ? params.borderWidth
                : Math.max(1, Math.round(params.borderWidth * factor))
              : 0;
            const canvasW = drawW + pad * 2 + borderWidth * 2;
            const canvasH = drawH + pad * 2 + topBar + borderWidth * 2;
            lastWidth = canvasW;
            lastHeight = canvasH;

            const canvas = document.createElement('canvas');
            canvas.width = canvasW;
            canvas.height = canvasH;

            try {
              const ctx = canvas.getContext('2d');
              if (!ctx) continue;

              if (params.framed) {
                // Solid architectural dark studio backdrop (no gradients, no glassmorphism)
                ctx.fillStyle = '#0D0E10';
                ctx.fillRect(0, 0, canvasW, canvasH);

                const fx = pad;
                const fy = pad;
                const fw = drawW + borderWidth * 2;
                const fh = drawH + topBar + borderWidth * 2;

                ctx.fillStyle = '#181A1F';
                ctx.fillRect(fx, fy, fw, fh);
                ctx.strokeStyle = '#323741';
                ctx.lineWidth = borderWidth;
                ctx.strokeRect(
                  fx + borderWidth / 2,
                  fy + borderWidth / 2,
                  fw - borderWidth,
                  fh - borderWidth,
                );

                // Architectural top chrome bar
                ctx.fillStyle = '#141619';
                ctx.fillRect(fx + borderWidth, fy + borderWidth, drawW, topBar);
                ctx.fillStyle = '#2A2F38';
                ctx.fillRect(fx + borderWidth, fy + borderWidth + topBar - 1, drawW, 1);

                const fontSize = Math.max(11, Math.round(topBar * 0.34));
                ctx.font = `600 ${fontSize}px "Segoe UI", system-ui, monospace`;
                ctx.fillStyle = '#FF4D00';
                ctx.textBaseline = 'middle';
                const textY = fy + borderWidth + topBar / 2;
                ctx.fillText(params.labelText, fx + borderWidth + 16, textY);

                ctx.font = `400 ${Math.max(10, Math.round(fontSize * 0.88))}px Consolas, monospace`;
                ctx.fillStyle = '#9AA1AE';
                ctx.textAlign = 'right';
                ctx.fillText(params.urlText, fx + borderWidth + drawW - 16, textY);
                ctx.textAlign = 'left';

                ctx.drawImage(img, fx + borderWidth, fy + borderWidth + topBar, drawW, drawH);
              } else {
                ctx.drawImage(img, 0, 0, drawW, drawH);
              }

              if (params.needsFoldOverlay) {
                const imgX = params.framed ? pad + borderWidth : 0;
                const imgY = params.framed ? pad + borderWidth + topBar : 0;
                ctx.save();
                ctx.strokeStyle = 'rgba(255, 77, 0, 0.75)';
                ctx.lineWidth = Math.max(1, Math.round(params.dpr * factor));
                ctx.setLineDash([
                  Math.max(4, Math.round(6 * params.dpr * factor)),
                  Math.max(3, Math.round(4 * params.dpr * factor)),
                ]);
                ctx.beginPath();
                if (params.foldAxis === 'vertical') {
                  const cx = imgX + (drawW * params.foldPos) / 100;
                  ctx.moveTo(cx, imgY);
                  ctx.lineTo(cx, imgY + drawH);
                } else {
                  const cy = imgY + (drawH * params.foldPos) / 100;
                  ctx.moveTo(imgX, cy);
                  ctx.lineTo(imgX + drawW, cy);
                }
                ctx.stroke();
                ctx.restore();
              }

              const outDataUrl = canvas.toDataURL(params.mime, params.quality / 100);
              const expectedPrefix = `data:${params.mime};base64,`;
              if (outDataUrl !== 'data:,' && outDataUrl.startsWith(expectedPrefix)) {
                const base64 = outDataUrl.slice(expectedPrefix.length);
                if (base64.length > 0) {
                  return {
                    base64,
                    width: canvas.width,
                    height: canvas.height,
                  };
                }
              }
            } finally {
              canvas.width = 0;
              canvas.height = 0;
            }
          }
        } finally {
          img.src = '';
        }

        return {
          base64: '',
          width: lastWidth,
          height: lastHeight,
        };
      },
      {
        dataUrl,
        canvasW: layout.canvasW,
        canvasH: layout.canvasH,
        drawW: layout.drawW,
        drawH: layout.drawH,
        pad: layout.pad,
        topBar: layout.topBar,
        borderWidth: layout.borderWidth,
        framed: options.framed,
        needsFoldOverlay,
        foldAxis,
        foldPos,
        dpr: options.dpr,
        labelText,
        urlText,
        mime,
        quality: options.quality,
      },
    );

    const outBuffer = Buffer.from(evaluated.base64, 'base64');
    if (!hasValidImageMagicBytes(outBuffer, options.format)) {
      throw new Error(
        `Sandbox compositor failed to encode ${options.format} (${evaluated.width}x${evaluated.height}).`,
      );
    }

    return {
      buffer: outBuffer,
      outputWidth: evaluated.width,
      outputHeight: evaluated.height,
    };
  }

  public async render(options: CompositorRenderOptions): Promise<CompositorRenderResult> {
    throwIfAborted(options.signal);

    if (options.rawPngBuffer.byteLength === 0) {
      throw new Error('Captured PNG buffer is empty or malformed.');
    }
    const rawDims = readPngDimensions(options.rawPngBuffer);
    if (!rawDims) {
      throw new Error('Captured PNG buffer is empty or malformed.');
    }

    const effectiveFold = options.effectiveFoldConfig ?? options.device.foldConfig;
    const needsFoldOverlay =
      options.showFoldCrease && options.device.isFoldable && effectiveFold?.state === 'unfolded';

    if (!options.framed && !needsFoldOverlay && options.format === 'png') {
      return {
        buffer: options.rawPngBuffer,
        outputWidth: rawDims.width,
        outputHeight: rawDims.height,
      };
    }

    const layout = computeCompositorLayout({
      rawWidth: rawDims.width,
      rawHeight: rawDims.height,
      dpr: options.dpr,
      framed: options.framed,
      format: options.format,
      maxPixelArea: this.maxCapturePixelArea,
    });

    return this.runSerialized(async () => {
      throwIfAborted(options.signal);
      try {
        return await this.executeInSandbox(options, layout, needsFoldOverlay);
      } catch (err) {
        if (options.signal?.aborted) {
          throwIfAborted(options.signal);
        }
        if (isTargetClosedError(err)) {
          await this.dispose();
          return await this.executeInSandbox(options, layout, needsFoldOverlay);
        }
        throw err;
      }
    });
  }
}
