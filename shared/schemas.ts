import { z } from 'zod';

export const CaptureModeSchema = z.enum(['viewport', 'fullpage', 'selector', 'clip']);
export type CaptureMode = z.infer<typeof CaptureModeSchema>;

export const ImageFormatSchema = z.enum(['png', 'webp', 'jpeg', 'pdf']);
export type ImageFormat = z.infer<typeof ImageFormatSchema>;

export const OrientationSchema = z.enum(['portrait', 'landscape']);
export type Orientation = z.infer<typeof OrientationSchema>;

export const ColorSchemeSchema = z.enum(['light', 'dark', 'no-preference']);
export type ColorScheme = z.infer<typeof ColorSchemeSchema>;

export const ClipRectSchema = z.object({
  x: z.number().min(0).max(20000),
  y: z.number().min(0).max(50000),
  width: z.number().min(10).max(10000),
  height: z.number().min(10).max(20000),
});
export type ClipRect = z.infer<typeof ClipRectSchema>;

export const CustomViewportSchema = z.object({
  id: z.string().min(1).max(64).regex(/^[a-z0-9-]+$/),
  name: z.string().min(1).max(80),
  width: z.number().int().min(200).max(4096),
  height: z.number().int().min(200).max(4096),
  dpr: z.number().min(1).max(4),
  isMobile: z.boolean().default(false),
  hasTouch: z.boolean().default(false),
  isFoldable: z.boolean().default(false),
  foldAxis: z.enum(['vertical', 'horizontal']).optional(),
});
export type CustomViewport = z.infer<typeof CustomViewportSchema>;

const SafeDeviceOrientationKeySchema = z
  .string()
  .min(1)
  .max(64)
  .refine((k) => k !== '__proto__' && k !== 'constructor' && k !== 'prototype', {
    message: 'Invalid device orientation key.',
  });

const DeviceOrientationsSchema = z
  .unknown()
  .superRefine((raw, ctx) => {
    if (raw === undefined || typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      return;
    }
    for (const k of Object.keys(raw)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') {
        ctx.addIssue({ code: 'custom', message: 'Invalid device orientation key.' });
      }
    }
  })
  .pipe(z.record(SafeDeviceOrientationKeySchema, OrientationSchema))
  .optional();

export const CaptureDeviceTargetSchema = z.object({
  deviceId: z.string().min(1).max(64),
  width: z.number().int().min(200).max(4096).optional(),
  height: z.number().int().min(200).max(4096).optional(),
  dpr: z.number().min(1).max(4).optional(),
  orientation: OrientationSchema.optional(),
});
export type CaptureDeviceTarget = z.infer<typeof CaptureDeviceTargetSchema>;

export const CaptureRequestSchema = z.object({
  url: z.string().trim().min(4).max(2048),
  allowLocalhost: z.boolean().default(false),
  targets: z.array(CaptureDeviceTargetSchema).min(1).max(16),
  mode: CaptureModeSchema.default('viewport'),
  format: ImageFormatSchema.default('png'),
  quality: z.number().int().min(50).max(100).default(95),
  orientation: OrientationSchema.default('portrait'),
  deviceOrientations: DeviceOrientationsSchema,
  colorScheme: ColorSchemeSchema.default('light'),
  reducedMotion: z.boolean().default(false),
  blockTrackers: z.boolean().default(true),
  framed: z.boolean().default(false),
  showFoldCrease: z.boolean().default(true),
  selector: z.string().trim().max(1024).optional(),
  selectorPadding: z.number().int().min(0).max(120).default(0),
  clip: ClipRectSchema.optional(),
  waitMs: z.number().int().min(0).max(10000).default(600),
  hideScrollbars: z.boolean().default(true),
});
export type ParsedCaptureRequest = z.infer<typeof CaptureRequestSchema>;
export type CaptureRequest = Omit<ParsedCaptureRequest, 'orientation'> & {
  orientation?: Orientation;
};

export const CaptureJobStatusSchema = z.enum([
  'queued',
  'running',
  'completed',
  'failed',
  'cancelled',
]);
export type CaptureJobStatus = z.infer<typeof CaptureJobStatusSchema>;

export const CaptureJobRequestSchema = CaptureRequestSchema.omit({ url: true })
  .extend({
    url: z.string().trim().min(4).max(2048).optional(),
    urls: z.array(z.string().trim().min(4).max(2048)).min(1).max(15).optional(),
  })
  .refine((d) => Boolean(d.url) || Boolean(d.urls && d.urls.length > 0), {
    message: 'Either url or urls is required.',
  });
export type CaptureJobRequest = z.infer<typeof CaptureJobRequestSchema>;

export interface CaptureJobError {
  deviceId?: string;
  url?: string;
  code?: string;
  message: string;
}

export interface CaptureJobStartResponse {
  jobId: string;
  totalSteps: number;
}

export interface CaptureJobState {
  id: string;
  status: CaptureJobStatus;
  completedSteps: number;
  totalSteps: number;
  currentDeviceId?: string;
  currentDeviceName?: string;
  currentUrl?: string;
  results: CaptureRecord[];
  errors: CaptureJobError[];
}

export const InspectRequestSchema = z.object({
  url: z.string().trim().min(4).max(2048),
  allowLocalhost: z.boolean().default(false),
  deviceId: z.string().min(1).max(64).default('desktop-fhd'),
  width: z.number().int().min(200).max(4096).optional(),
  height: z.number().int().min(200).max(4096).optional(),
  orientation: OrientationSchema.default('portrait'),
  colorScheme: ColorSchemeSchema.default('light'),
  blockTrackers: z.boolean().default(true),
  waitMs: z.number().int().min(0).max(8000).default(500),
});
export type InspectRequest = z.infer<typeof InspectRequestSchema>;

export const CrawlRequestSchema = z.object({
  url: z.string().trim().min(4).max(2048),
  allowLocalhost: z.boolean().default(false),
  maxPages: z.number().int().min(1).max(15).default(8),
  maxDepth: z.number().int().min(1).max(2).default(1),
});
export type CrawlRequest = z.infer<typeof CrawlRequestSchema>;

export const BatchExportRequestSchema = z.object({
  captureIds: z.array(z.string().uuid()).min(1).max(60),
});
export type BatchExportRequest = z.infer<typeof BatchExportRequestSchema>;

export const CreateCustomPresetSchema = z.object({
  name: z.string().trim().min(2).max(60),
  category: z.enum(['foldable', 'mobile', 'tablet', 'laptop', 'desktop', 'tv-social']),
  width: z.number().int().min(200).max(4096),
  height: z.number().int().min(200).max(4096),
  dpr: z.number().min(1).max(4).default(2),
  isMobile: z.boolean().default(false),
  hasTouch: z.boolean().default(false),
  isFoldable: z.boolean().default(false),
  foldAxis: z.enum(['vertical', 'horizontal']).nullable().default(null),
});
export type CreateCustomPresetInput = z.infer<typeof CreateCustomPresetSchema>;

export interface CaptureRecord {
  id: string;
  url: string;
  normalizedUrl: string;
  pageTitle: string;
  deviceId: string;
  deviceName: string;
  category: string;
  width: number;
  height: number;
  outputWidth: number;
  outputHeight: number;
  dpr: number;
  orientation: Orientation;
  mode: CaptureMode;
  format: ImageFormat;
  selector: string | null;
  clipJson: string | null;
  framed: boolean;
  foldCreaseApplied: boolean;
  fileName: string;
  fileSize: number;
  sha256: string;
  durationMs: number;
  createdAt: string;
}

export interface InspectedElementBox {
  selector: string;
  tag: string;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface InspectResult {
  url: string;
  pageTitle: string;
  viewportWidth: number;
  viewportHeight: number;
  documentWidth: number;
  documentHeight: number;
  previewDataUrl: string;
  elements: InspectedElementBox[];
}

export interface SecurityEventRecord {
  id: number;
  eventType: string;
  severity: 'info' | 'warn' | 'blocked' | 'critical';
  targetUrl: string | null;
  detail: string;
  createdAt: string;
}

export interface SecurityPosture {
  boundHost: string;
  port: number;
  sessionAuthenticated: boolean;
  csrfEnforced: boolean;
  ssrfFirewallActive: boolean;
  dnsRebindingProtection: boolean;
  browserSandboxActive: boolean;
  totalBlockedAttempts: number;
  totalCaptures: number;
  storageBytes: number;
}
