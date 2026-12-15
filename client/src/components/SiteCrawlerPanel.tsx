import { useEffect, useRef, useState } from 'react';
import { Camera, CheckSquare, Globe, Loader2, Network, Square, XCircle } from 'lucide-react';
import type { CaptureJobState, CaptureRecord } from '@shared/schemas';
import { api, ApiError, type CrawledPage } from '../lib/api';

interface SiteCrawlerPanelProps {
  rootUrl: string;
  allowLocalhost: boolean;
  selectedDeviceIds: string[];
  onBatchCaptureUrl: (targetUrl: string) => Promise<CaptureRecord[]>;
  onBatchCaptureUrls?: (targetUrls: string[]) => Promise<{ records: CaptureRecord[]; cancelled: boolean }>;
  onCancelBatch?: () => Promise<void> | void;
  jobProgress?: CaptureJobState | null;
  capturing?: boolean;
  cancelling?: boolean;
  onBatchComplete: (records: CaptureRecord[], cancelled?: boolean) => void;
}

export function SiteCrawlerPanel({
  rootUrl,
  allowLocalhost,
  selectedDeviceIds,
  onBatchCaptureUrl,
  onBatchCaptureUrls,
  onCancelBatch,
  jobProgress = null,
  capturing: externalCapturing = false,
  cancelling: externalCancelling = false,
  onBatchComplete,
}: SiteCrawlerPanelProps) {
  const prevRootUrlRef = useRef(rootUrl);
  const cancelLoopRef = useRef(false);

  const [maxPages, setMaxPages] = useState(6);
  const [maxDepth, setMaxDepth] = useState(1);
  const [crawling, setCrawling] = useState(false);
  const [pages, setPages] = useState<CrawledPage[]>([]);
  const [checkedUrls, setCheckedUrls] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [batchStatus, setBatchStatus] = useState<string | null>(null);
  const [batchActive, setBatchActive] = useState(false);
  const [localCancelling, setLocalCancelling] = useState(false);
  const [fallbackProgress, setFallbackProgress] = useState<{
    completed: number;
    total: number;
    currentUrl: string;
  } | null>(null);

  useEffect(() => {
    if (prevRootUrlRef.current !== rootUrl) {
      prevRootUrlRef.current = rootUrl;
      setPages([]);
      setCheckedUrls([]);
      setError(null);
      setBatchStatus(null);
    }
  }, [rootUrl]);

  const isBatchCapturing = batchActive;
  const isCancelling = externalCancelling || localCancelling;

  const handleDiscover = async () => {
    if (!rootUrl.trim()) {
      setError('Enter a starting website address in the top bar first.');
      return;
    }
    setCrawling(true);
    setError(null);
    setBatchStatus(null);
    setPages([]);
    setCheckedUrls([]);
    try {
      const res = await api.crawl({
        url: rootUrl.trim(),
        allowLocalhost,
        maxPages,
        maxDepth,
      });
      setPages(res.pages);
      setCheckedUrls(res.pages.map((p) => p.url));
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      const baseMsg = err instanceof Error ? err.message : 'Site discovery failed.';
      const localhostHint =
        !allowLocalhost && /localhost|127\.0\.0\.1|loopback/i.test(baseMsg)
          ? ' Use "Enable Localhost Mode" in the notice bar above, then try again.'
          : '';
      setError(`${baseMsg}${localhostHint}`);
    } finally {
      setCrawling(false);
    }
  };

  const toggleUrl = (u: string) => {
    setCheckedUrls((prev) => (prev.includes(u) ? prev.filter((item) => item !== u) : [...prev, u]));
  };

  const handleCancelClick = () => {
    cancelLoopRef.current = true;
    setLocalCancelling(true);
    void onCancelBatch?.();
  };

  const handleBatchCapture = async () => {
    if (checkedUrls.length === 0 || selectedDeviceIds.length === 0 || isBatchCapturing || externalCapturing) return;
    cancelLoopRef.current = false;
    setLocalCancelling(false);
    setBatchActive(true);
    setError(null);
    setBatchStatus(null);

    try {
      if (onBatchCaptureUrls) {
        const result = await onBatchCaptureUrls(checkedUrls);
        if (result.cancelled) {
          setBatchStatus(
            `Batch capture cancelled. Saved ${result.records.length} capture${result.records.length === 1 ? '' : 's'}.`,
          );
          onBatchComplete(result.records, true);
          return;
        }
        if (result.records.length > 0) {
          setBatchStatus(
            `Batch capture completed (${result.records.length} screenshot${result.records.length === 1 ? '' : 's'}).`,
          );
        }
        onBatchComplete(result.records, false);
        return;
      }

      const collected: CaptureRecord[] = [];
      for (let i = 0; i < checkedUrls.length; i += 1) {
        if (cancelLoopRef.current) break;
        const target = checkedUrls[i];
        if (!target) continue;
        setFallbackProgress({ completed: i, total: checkedUrls.length, currentUrl: target });
        const created = await onBatchCaptureUrl(target);
        collected.push(...created);
        if (cancelLoopRef.current) break;
      }

      if (cancelLoopRef.current) {
        setBatchStatus(
          `Batch capture cancelled. Saved ${collected.length} capture${collected.length === 1 ? '' : 's'}.`,
        );
        onBatchComplete(collected, true);
      } else {
        onBatchComplete(collected, false);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      setError(err instanceof Error ? err.message : 'Batch capture interrupted.');
    } finally {
      setBatchActive(false);
      setLocalCancelling(false);
      setFallbackProgress(null);
    }
  };

  const totalShotsPlanned = Math.max(1, checkedUrls.length * selectedDeviceIds.length);
  const progressTotal = jobProgress?.totalSteps ?? fallbackProgress?.total ?? totalShotsPlanned;
  const progressCompleted = jobProgress?.completedSteps ?? fallbackProgress?.completed ?? 0;
  const progressPct = Math.min(100, Math.round((progressCompleted / Math.max(1, progressTotal)) * 100));
  const progressCurrentUrl = jobProgress?.currentUrl ?? fallbackProgress?.currentUrl ?? checkedUrls[0] ?? rootUrl;
  const progressCurrentDevice = jobProgress?.currentDeviceName ?? null;

  return (
    <div className="flex-1 p-4 sm:p-6 overflow-y-auto min-w-0 max-w-full">
      <div className="max-w-5xl mx-auto space-y-6 min-w-0">
        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 sm:p-6 min-w-0">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--border-subtle)] pb-4 mb-5">
            <div className="min-w-0">
              <div className="text-[11px] font-mono-tech uppercase tracking-wider text-[var(--text-muted)]">
                Whole-Site Multi-Page Engine
              </div>
              <h2 className="text-lg font-semibold text-[var(--text-primary)] mt-0.5">
                Multi-Page Site Crawler &amp; Batch Capture
              </h2>
              <p className="text-xs text-[var(--text-secondary)] mt-1">
                Discovers internal pages on the same website origin, then captures every checked page across your{' '}
                {selectedDeviceIds.length} active screen{selectedDeviceIds.length === 1 ? '' : 's'}.
              </p>
            </div>
            <div className="font-mono-tech text-xs px-3 py-1.5 bg-[var(--bg-base)] border border-[var(--border-strong)] text-[var(--text-secondary)] shrink-0">
              Active Devices: <strong className="text-[var(--accent)]">{selectedDeviceIds.length}</strong>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
            <div>
              <label
                htmlFor="crawler-max-pages"
                className="block text-xs font-mono-tech uppercase text-[var(--text-secondary)] mb-1.5"
              >
                Max Pages (1–15)
              </label>
              <input
                id="crawler-max-pages"
                type="number"
                min={1}
                max={15}
                value={maxPages}
                onChange={(e) => setMaxPages(Math.max(1, Math.min(15, Number(e.target.value) || 1)))}
                className="w-full px-3 py-2 bg-[var(--bg-base)] border border-[var(--border-strong)] font-mono-tech text-sm text-[var(--text-primary)]"
              />
            </div>

            <div>
              <label
                htmlFor="crawler-max-depth"
                className="block text-xs font-mono-tech uppercase text-[var(--text-secondary)] mb-1.5"
              >
                Crawl Depth
              </label>
              <select
                id="crawler-max-depth"
                value={maxDepth}
                onChange={(e) => setMaxDepth(Number(e.target.value))}
                className="w-full px-3 py-2 bg-[var(--bg-base)] border border-[var(--border-strong)] font-mono-tech text-sm text-[var(--text-primary)]"
              >
                <option value={1}>Depth 1 (Direct Links)</option>
                <option value={2}>Depth 2 (Nested Routes)</option>
              </select>
            </div>

            <button
              type="button"
              onClick={() => void handleDiscover()}
              disabled={crawling || isBatchCapturing}
              className="py-2.5 px-4 bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-xs font-semibold text-[var(--text-primary)] flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {crawling ? (
                <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" aria-hidden="true" />
              ) : (
                <Network className="w-4 h-4 text-[var(--accent)]" aria-hidden="true" />
              )}
              <span>{crawling ? 'Discovering Internal Pages...' : 'Discover Site Routes'}</span>
            </button>
          </div>

          {error && (
            <div
              role="alert"
              className="mt-4 p-3 bg-[var(--bg-base)] border border-[var(--status-danger)] text-xs text-[var(--text-primary)] break-words"
            >
              {error}
            </div>
          )}

          {batchStatus && !isBatchCapturing && (
            <div
              role="status"
              className="mt-4 p-3 bg-[var(--bg-base)] border border-[var(--status-warn)] text-xs text-[var(--text-primary)] break-words"
            >
              {batchStatus}
            </div>
          )}

          {isBatchCapturing && (
            <div className="mt-4 p-4 bg-[var(--bg-base)] border border-[var(--accent)] space-y-3 min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono-tech min-w-0">
                <span className="text-[var(--accent)] font-semibold">
                  CAPTURING SHOT {progressCompleted} / {progressTotal}
                  {progressCurrentDevice ? ` · ${progressCurrentDevice}` : ''}
                </span>
                <span className="text-[var(--text-secondary)] truncate max-w-full sm:max-w-md min-w-0">
                  {progressCurrentUrl}
                </span>
              </div>
              <div
                role="progressbar"
                aria-label="Batch capture progress"
                aria-valuemin={0}
                aria-valuemax={progressTotal}
                aria-valuenow={progressCompleted}
                className="h-2 w-full bg-[var(--bg-elevated)] border border-[var(--border-subtle)] overflow-hidden"
              >
                <div className="h-full bg-[var(--accent)] transition-all duration-200" style={{ width: `${progressPct}%` }} />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono-tech text-[11px] text-[var(--text-muted)]">{progressPct}% complete</span>
                <button
                  type="button"
                  onClick={handleCancelClick}
                  disabled={isCancelling}
                  className="px-3 py-1.5 text-xs font-semibold border border-[var(--status-danger)] text-[var(--status-danger)] hover:bg-[var(--bg-elevated)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{isCancelling ? 'Cancelling Batch...' : 'Cancel Batch Capture'}</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Discovered Routes Table */}
        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] min-w-0">
          <div className="px-4 sm:px-5 py-3 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs font-mono-tech uppercase text-[var(--text-secondary)]">
              Discovered Pages ({pages.length}) · Selected ({checkedUrls.length})
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {pages.length > 0 && (
                <button
                  type="button"
                  disabled={isBatchCapturing}
                  onClick={() => setCheckedUrls(checkedUrls.length === pages.length ? [] : pages.map((p) => p.url))}
                  className="px-2.5 py-1.5 text-xs border border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-40"
                >
                  {checkedUrls.length === pages.length ? 'Deselect All' : 'Select All'}
                </button>
              )}
              <button
                type="button"
                disabled={checkedUrls.length === 0 || selectedDeviceIds.length === 0 || isBatchCapturing || externalCapturing}
                onClick={() => void handleBatchCapture()}
                className="px-4 py-1.5 text-xs font-semibold bg-[var(--accent)] hover:bg-[var(--accent-hover)] disabled:opacity-40 text-[var(--accent-ink)] flex items-center gap-2 cursor-pointer"
              >
                {isBatchCapturing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Camera className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>Batch Capture ({checkedUrls.length * selectedDeviceIds.length} Shots)</span>
              </button>
            </div>
          </div>

          {pages.length === 0 ? (
            <div className="p-8 sm:p-10 text-center">
              <Globe className="w-7 h-7 text-[var(--text-muted)] mx-auto mb-2" aria-hidden="true" />
              <div className="text-sm font-medium text-[var(--text-primary)]">No routes scanned yet</div>
              <p className="text-xs text-[var(--text-secondary)] mt-1">
                Click <strong>Discover Site Routes</strong> to find same-origin pages from your target URL.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-subtle)]">
              {pages.map((page) => {
                const isChecked = checkedUrls.includes(page.url);
                return (
                  <button
                    key={page.url}
                    type="button"
                    aria-pressed={isChecked}
                    disabled={isBatchCapturing}
                    onClick={() => toggleUrl(page.url)}
                    className="w-full px-4 sm:px-5 py-3 flex items-center justify-between gap-4 text-left hover:bg-[var(--bg-elevated)] cursor-pointer transition-colors disabled:opacity-60"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {isChecked ? (
                        <CheckSquare className="w-4 h-4 text-[var(--accent)] shrink-0" aria-hidden="true" />
                      ) : (
                        <Square className="w-4 h-4 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
                      )}
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-[var(--text-primary)] truncate">{page.title}</div>
                        <div className="font-mono-tech text-[11px] text-[var(--text-secondary)] truncate">{page.url}</div>
                      </div>
                    </div>
                    <span className="font-mono-tech text-[10px] px-2 py-0.5 border border-[var(--border-strong)] text-[var(--text-muted)] shrink-0">
                      DEPTH {page.depth}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
