import crypto from 'node:crypto';
import type {
  CaptureJobError,
  CaptureJobRequest,
  CaptureJobStartResponse,
  CaptureJobState,
  CaptureJobStatus,
  CaptureRecord,
} from '../../shared/schemas.js';
import { CaptureCancelledError, type CaptureEngine } from './captureEngine.js';

export interface CaptureJobManagerOptions {
  maxJobs?: number;
  jobTtlMs?: number;
  now?: () => number;
}

export class CaptureJobCapacityError extends Error {
  constructor(maxJobs: number) {
    super(`Too many active capture jobs (limit: ${maxJobs}). Please wait or cancel an existing job.`);
    this.name = 'CaptureJobCapacityError';
  }
}

interface InternalCaptureJob {
  id: string;
  status: CaptureJobStatus;
  completedSteps: number;
  totalSteps: number;
  currentDeviceId?: string;
  currentDeviceName?: string;
  currentUrl?: string;
  results: CaptureRecord[];
  errors: CaptureJobError[];
  createdAt: number;
  finishedAt?: number;
  abortController: AbortController;
  runPromise: Promise<void>;
}

function isTerminalStatus(status: CaptureJobStatus): boolean {
  return status === 'completed' || status === 'failed' || status === 'cancelled';
}

function isJobCancelled(job: InternalCaptureJob): boolean {
  return job.status === 'cancelled' || job.abortController.signal.aborted;
}

export class CaptureJobManager {
  private readonly jobs = new Map<string, InternalCaptureJob>();
  private readonly maxJobs: number;
  private readonly jobTtlMs: number;
  private readonly now: () => number;

  constructor(
    private readonly engine: Pick<CaptureEngine, 'executeCaptureJob'>,
    options?: CaptureJobManagerOptions,
  ) {
    this.maxJobs = Math.max(1, options?.maxJobs ?? 100);
    this.jobTtlMs = Math.max(1, options?.jobTtlMs ?? 15 * 60 * 1000);
    this.now = options?.now ?? (() => Date.now());
  }

  public prune(evictToFit = false): void {
    const current = this.now();
    for (const [id, job] of this.jobs.entries()) {
      if (
        isTerminalStatus(job.status) &&
        job.finishedAt !== undefined &&
        current - job.finishedAt >= this.jobTtlMs
      ) {
        this.jobs.delete(id);
      }
    }

    if (evictToFit && this.jobs.size >= this.maxJobs) {
      for (const [id, job] of this.jobs.entries()) {
        if (this.jobs.size < this.maxJobs) break;
        if (isTerminalStatus(job.status)) {
          this.jobs.delete(id);
        }
      }
    }
  }

  public jobCount(): number {
    return this.jobs.size;
  }

  public startJob(request: CaptureJobRequest): CaptureJobStartResponse {
    this.prune(true);
    if (this.jobs.size >= this.maxJobs) {
      throw new CaptureJobCapacityError(this.maxJobs);
    }

    const effectiveUrls =
      request.urls && request.urls.length > 0
        ? Array.from(new Set(request.urls))
        : [request.url!];

    const id = crypto.randomUUID();
    const totalSteps = effectiveUrls.length * request.targets.length;
    const abortController = new AbortController();

    const job: InternalCaptureJob = {
      id,
      status: 'queued',
      completedSteps: 0,
      totalSteps,
      results: [],
      errors: [],
      createdAt: this.now(),
      abortController,
      runPromise: Promise.resolve(),
    };

    this.jobs.set(id, job);
    job.runPromise = this.runJob(job, request, effectiveUrls);

    return { jobId: id, totalSteps };
  }

  private async runJob(
    job: InternalCaptureJob,
    request: CaptureJobRequest,
    urls: string[],
  ): Promise<void> {
    if (isJobCancelled(job)) {
      job.status = 'cancelled';
      job.currentDeviceId = undefined;
      job.currentDeviceName = undefined;
      job.currentUrl = undefined;
      job.finishedAt ??= this.now();
      return;
    }

    try {
      await this.engine.executeCaptureJob(request, urls, {
        signal: job.abortController.signal,
        onSlotAcquired: () => {
          if (!isJobCancelled(job) && job.status === 'queued') {
            job.status = 'running';
          }
        },
        onStepStart: (info) => {
          if (isJobCancelled(job)) return;
          job.status = 'running';
          job.currentUrl = info.url;
          job.currentDeviceId = info.deviceId;
          job.currentDeviceName = info.deviceName;
        },
        onStepComplete: (record) => {
          if (isJobCancelled(job)) return;
          job.results.push(record);
          job.completedSteps = Math.min(job.totalSteps, job.completedSteps + 1);
        },
        onStepError: (err) => {
          if (isJobCancelled(job)) return;
          job.errors.push(err);
          job.completedSteps = Math.min(job.totalSteps, job.completedSteps + 1);
        },
        onUrlBlocked: ({ url, code, message, stepCount }) => {
          if (isJobCancelled(job)) return;
          job.errors.push({ url, code, message });
          job.completedSteps = Math.min(job.totalSteps, job.completedSteps + stepCount);
        },
      });

      if (isJobCancelled(job)) {
        job.status = 'cancelled';
      } else if (job.results.length === 0 && job.errors.length > 0) {
        job.status = 'failed';
      } else {
        job.status = 'completed';
      }
    } catch (err) {
      if (isJobCancelled(job) || err instanceof CaptureCancelledError) {
        job.status = 'cancelled';
      } else {
        job.errors.push({
          message: err instanceof Error ? err.message : 'Capture job failed unexpectedly.',
        });
        job.status = job.results.length === 0 ? 'failed' : 'completed';
      }
    } finally {
      job.currentDeviceId = undefined;
      job.currentDeviceName = undefined;
      job.currentUrl = undefined;
      job.finishedAt ??= this.now();
    }
  }

  private toSnapshot(job: InternalCaptureJob): CaptureJobState {
    return {
      id: job.id,
      status: job.status,
      completedSteps: job.completedSteps,
      totalSteps: job.totalSteps,
      ...(job.currentDeviceId !== undefined ? { currentDeviceId: job.currentDeviceId } : {}),
      ...(job.currentDeviceName !== undefined ? { currentDeviceName: job.currentDeviceName } : {}),
      ...(job.currentUrl !== undefined ? { currentUrl: job.currentUrl } : {}),
      results: [...job.results],
      errors: job.errors.map((e) => ({ ...e })),
    };
  }

  public getJob(id: string): CaptureJobState | null {
    this.prune();
    const job = this.jobs.get(id);
    return job ? this.toSnapshot(job) : null;
  }

  public cancelJob(id: string): CaptureJobState | null {
    this.prune();
    const job = this.jobs.get(id);
    if (!job) return null;

    if (!isTerminalStatus(job.status)) {
      job.status = 'cancelled';
      job.currentDeviceId = undefined;
      job.currentDeviceName = undefined;
      job.currentUrl = undefined;
      job.finishedAt = this.now();
      if (!job.abortController.signal.aborted) {
        job.abortController.abort(new CaptureCancelledError());
      }
    }

    return this.toSnapshot(job);
  }

  public async shutdown(): Promise<void> {
    const pending: Array<Promise<void>> = [];
    for (const job of this.jobs.values()) {
      if (!isTerminalStatus(job.status)) {
        job.status = 'cancelled';
        job.currentDeviceId = undefined;
        job.currentDeviceName = undefined;
        job.currentUrl = undefined;
        job.finishedAt = this.now();
        if (!job.abortController.signal.aborted) {
          job.abortController.abort(new CaptureCancelledError());
        }
      }
      pending.push(job.runPromise);
    }
    await Promise.allSettled(pending);
    this.jobs.clear();
  }
}
