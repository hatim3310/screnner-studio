import type { DeviceCategory, DevicePack, DevicePreset } from '@shared/devices';
import type {
  CaptureDeviceTarget,
  CaptureJobError,
  CaptureJobStartResponse,
  CaptureJobState,
  CaptureJobStatus,
  CaptureMode,
  CaptureRecord,
  CaptureRequest,
  ClipRect,
  ColorScheme,
  CrawlRequest,
  CreateCustomPresetInput,
  ImageFormat,
  InspectRequest,
  InspectResult,
  Orientation,
  SecurityEventRecord,
  SecurityPosture,
} from '@shared/schemas';

export type {
  CaptureJobError,
  CaptureJobStartResponse,
  CaptureJobState,
  CaptureJobStatus,
};

export interface AuthStatusResponse {
  authenticated: boolean;
  csrfToken?: string;
}

export interface DevicesCatalogResponse {
  categories: Record<DeviceCategory, string>;
  presets: DevicePreset[];
  packs: DevicePack[];
}

export interface CaptureResponse {
  captures: CaptureRecord[];
  errors: Array<{ deviceId: string; error: string }>;
}

export interface CaptureJobPayload {
  url?: string;
  urls?: string[];
  targets: CaptureDeviceTarget[];
  allowLocalhost?: boolean;
  mode?: CaptureMode;
  format?: ImageFormat;
  quality?: number;
  orientation?: Orientation;
  deviceOrientations?: Record<string, Orientation>;
  colorScheme?: ColorScheme;
  reducedMotion?: boolean;
  blockTrackers?: boolean;
  framed?: boolean;
  showFoldCrease?: boolean;
  selector?: string;
  selectorPadding?: number;
  clip?: ClipRect;
  waitMs?: number;
  hideScrollbars?: boolean;
}

export type CaptureJobCancelResponse = CaptureJobState & { ok: boolean };

export interface ListCapturesParams {
  category?: string;
  search?: string;
  limit?: number;
  offset?: number;
}

export interface ListCapturesResponse {
  captures: CaptureRecord[];
  total: number;
  limit: number;
  offset: number;
}

export interface CrawledPage {
  url: string;
  title: string;
  depth: number;
}

export interface SecurityPostureResponse {
  posture: SecurityPosture;
  events: SecurityEventRecord[];
}

export type UnauthorizedHandler = (message: string, code?: string) => void;

export class ApiError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export class ApiClient {
  private csrfToken = '';
  private unauthorizedHandler: UnauthorizedHandler | null = null;

  public setCsrfToken(token: string): void {
    this.csrfToken = token;
  }

  public setUnauthorizedHandler(handler: UnauthorizedHandler | null): void {
    this.unauthorizedHandler = handler;
  }

  private async requestRaw(url: string, init?: RequestInit, fallbackError = 'Request failed'): Promise<Response> {
    const headers = new Headers(init?.headers);
    const method = (init?.method ?? 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      if (!headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      if (this.csrfToken) {
        headers.set('X-CSRF-Token', this.csrfToken);
      }
    }

    const res = await fetch(url, {
      ...init,
      headers,
      credentials: 'same-origin',
    });

    if (!res.ok) {
      const data: unknown = await res.json().catch(() => null);
      const message =
        isRecord(data) && typeof data.error === 'string' && data.error.trim().length > 0
          ? data.error
          : `${fallbackError} (${res.status})`;
      const code =
        isRecord(data) && typeof data.code === 'string' && data.code.trim().length > 0
          ? data.code
          : `HTTP_${res.status}`;

      const isUnlockEndpoint = url === '/api/auth/unlock' || url.startsWith('/api/auth/unlock?');
      if (res.status === 401 && !isUnlockEndpoint) {
        this.csrfToken = '';
        this.unauthorizedHandler?.(message, code);
      }

      throw new ApiError(res.status, code, message);
    }

    return res;
  }

  private async requestJson<T>(url: string, init?: RequestInit): Promise<T> {
    const res = await this.requestRaw(url, init, 'Request failed');
    try {
      return (await res.json()) as T;
    } catch {
      throw new ApiError(res.status, 'INVALID_RESPONSE', 'Invalid server response.');
    }
  }

  public getAuthStatus(): Promise<AuthStatusResponse> {
    return this.requestJson<AuthStatusResponse>('/api/auth/status');
  }

  public unlock(token: string): Promise<AuthStatusResponse> {
    return this.requestJson<AuthStatusResponse>('/api/auth/unlock', {
      method: 'POST',
      body: JSON.stringify({ token }),
    });
  }

  public logout(): Promise<{ ok: boolean }> {
    return this.requestJson<{ ok: boolean }>('/api/auth/logout', { method: 'POST' });
  }

  public rotateSecret(): Promise<{ ok: boolean; csrfToken: string; newUnlockToken: string }> {
    return this.requestJson<{ ok: boolean; csrfToken: string; newUnlockToken: string }>('/api/auth/rotate', {
      method: 'POST',
    });
  }

  public getDevices(): Promise<DevicesCatalogResponse> {
    return this.requestJson<DevicesCatalogResponse>('/api/devices');
  }

  public createCustomPreset(input: CreateCustomPresetInput): Promise<{ preset: DevicePreset }> {
    return this.requestJson<{ preset: DevicePreset }>('/api/devices/custom', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  public deleteCustomPreset(id: string): Promise<{ ok: boolean }> {
    return this.requestJson<{ ok: boolean }>(`/api/devices/custom/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  }

  public capture(payload: CaptureRequest): Promise<CaptureResponse> {
    return this.requestJson<CaptureResponse>('/api/capture', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  public startCaptureJob(payload: CaptureJobPayload): Promise<CaptureJobStartResponse> {
    return this.requestJson<CaptureJobStartResponse>('/api/capture/jobs', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  public getCaptureJob(jobId: string): Promise<CaptureJobState> {
    return this.requestJson<CaptureJobState>(`/api/capture/jobs/${encodeURIComponent(jobId)}`);
  }

  public cancelCaptureJob(jobId: string): Promise<CaptureJobCancelResponse> {
    return this.requestJson<CaptureJobCancelResponse>(`/api/capture/jobs/${encodeURIComponent(jobId)}`, {
      method: 'DELETE',
    });
  }

  public inspect(payload: InspectRequest): Promise<InspectResult> {
    return this.requestJson<InspectResult>('/api/inspect', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  public crawl(payload: CrawlRequest): Promise<{ pages: CrawledPage[] }> {
    return this.requestJson<{ pages: CrawledPage[] }>('/api/crawl', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  public listCaptures(params?: ListCapturesParams): Promise<ListCapturesResponse> {
    const qs = new URLSearchParams();
    if (params?.category && params.category !== 'all') qs.set('category', params.category);
    if (params?.search) qs.set('search', params.search);
    if (params?.limit !== undefined) qs.set('limit', String(params.limit));
    if (params?.offset !== undefined) qs.set('offset', String(params.offset));
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return this.requestJson<ListCapturesResponse>(`/api/captures${suffix}`);
  }

  public deleteCapture(id: string): Promise<{ ok: boolean }> {
    return this.requestJson<{ ok: boolean }>(`/api/captures/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  }

  public purgeAllCaptures(): Promise<{ ok: boolean; deletedCount: number }> {
    return this.requestJson<{ ok: boolean; deletedCount: number }>('/api/captures', {
      method: 'DELETE',
    });
  }

  public async exportZip(captureIds: string[]): Promise<Blob> {
    const res = await this.requestRaw(
      '/api/captures/export-zip',
      {
        method: 'POST',
        body: JSON.stringify({ captureIds }),
      },
      'ZIP export failed',
    );
    return res.blob();
  }

  public getSecurityPosture(): Promise<SecurityPostureResponse> {
    return this.requestJson<SecurityPostureResponse>('/api/security/posture');
  }
}

export const api = new ApiClient();

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
