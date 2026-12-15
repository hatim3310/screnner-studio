import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import {
  AlertCircle,
  Archive,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Download,
  FileText,
  Globe,
  Images,
  Loader2,
  Lock,
  Moon,
  Network,
  RotateCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  XCircle,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  CATEGORY_LABELS,
  DEVICE_PACKS,
  DEVICE_PRESETS,
  type DeviceCategory,
  type DevicePack,
  type DevicePreset,
} from '@shared/devices';
import type {
  CaptureMode,
  CaptureRecord,
  ClipRect,
  ColorScheme,
  CreateCustomPresetInput,
  ImageFormat,
  Orientation,
} from '@shared/schemas';
import { api, ApiError, formatBytes, triggerBlobDownload, type CaptureJobPayload, type CaptureJobState } from './lib/api';
import { UnlockScreen } from './components/UnlockScreen';
import { ResponsiveMediaBar } from './components/ResponsiveMediaBar';
import { RegionPicker } from './components/RegionPicker';
import { SiteCrawlerPanel } from './components/SiteCrawlerPanel';
import { GalleryPanel } from './components/GalleryPanel';
import { SecurityCenter } from './components/SecurityCenter';
import { ViewportSchematic } from './components/ViewportSchematic';

gsap.registerPlugin(useGSAP);

type ActiveTab = 'studio' | 'region' | 'crawler' | 'gallery' | 'security';

const WORKSPACE_TABS: ReadonlyArray<{ id: ActiveTab; label: string; icon: typeof SlidersHorizontal }> = [
  { id: 'studio', label: 'Studio', icon: SlidersHorizontal },
  { id: 'region', label: 'Region', icon: Crosshair },
  { id: 'crawler', label: 'Full Site', icon: Network },
  { id: 'gallery', label: 'Gallery', icon: Images },
  { id: 'security', label: 'Security', icon: Shield },
];

export interface NormalizedUrlResult {
  normalized: string;
  valid: boolean;
  isLocalhost: boolean;
  error?: string;
}

export function normalizeUrlInput(raw: string): NormalizedUrlResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      normalized: '',
      valid: false,
      isLocalhost: false,
      error: 'Enter a website address (for example, https://example.com or http://localhost:3000).',
    };
  }

  const isHttpScheme = /^https?:\/\//i.test(trimmed);
  const looksLikeLoopbackNoScheme = /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(\/|$|\?|#)/i.test(trimmed);
  const looksLikeHostWithPort = /^[a-zA-Z0-9.-]+:\d+(\/|$|\?|#)/.test(trimmed);
  const hasExplicitScheme =
    /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) && !looksLikeLoopbackNoScheme && !looksLikeHostWithPort;
  if (hasExplicitScheme && !isHttpScheme) {
    return {
      normalized: trimmed,
      valid: false,
      isLocalhost: false,
      error: 'Only http:// and https:// website addresses are supported.',
    };
  }

  let candidate = trimmed;
  if (!isHttpScheme) {
    candidate = `${looksLikeLoopbackNoScheme ? 'http://' : 'https://'}${trimmed}`;
  }

  try {
    const parsed = new URL(candidate);
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
      return {
        normalized: trimmed,
        valid: false,
        isLocalhost: false,
        error: 'That does not look like a valid website address. Check the URL and try again.',
      };
    }
    const host = parsed.hostname.toLowerCase();
    const isLocalhost = host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
    return {
      normalized: candidate,
      valid: true,
      isLocalhost,
    };
  } catch {
    return {
      normalized: trimmed,
      valid: false,
      isLocalhost: false,
      error: 'That does not look like a valid website address. Check the URL and try again.',
    };
  }
}

const POLL_INTERVAL_MS = 350;

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

export function App() {
  const shellRef = useRef<HTMLDivElement>(null);
  const mountedRef = useRef(true);
  const activeJobIdRef = useRef<string | null>(null);
  const cancelRequestedRef = useRef(false);

  // Auth state
  const [authChecked, setAuthChecked] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [lockReason, setLockReason] = useState<string | null>(null);

  // Theme
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');

  // Navigation
  const [activeTab, setActiveTab] = useState<ActiveTab>('studio');

  // Catalog state
  const [categories, setCategories] = useState<Record<DeviceCategory, string>>(CATEGORY_LABELS);
  const [presets, setPresets] = useState<DevicePreset[]>([...DEVICE_PRESETS]);
  const [packs, setPacks] = useState<DevicePack[]>([...DEVICE_PACKS]);

  // Target & Capture configuration
  const [url, setUrl] = useState('https://example.com');
  const [allowLocalhost, setAllowLocalhost] = useState(false);
  const [selectedDeviceIds, setSelectedDeviceIds] = useState<string[]>([
    'iphone-fold-unfolded',
    'iphone-16-pro-max',
    'desktop-fhd',
  ]);
  const [focusedDeviceId, setFocusedDeviceId] = useState<string>('iphone-fold-unfolded');
  const [mode, setMode] = useState<CaptureMode>('viewport');
  const [format, setFormat] = useState<ImageFormat>('png');
  const [quality, setQuality] = useState(95);
  const [orientation, setOrientation] = useState<Orientation>('portrait');
  const [deviceOrientations, setDeviceOrientations] = useState<Record<string, Orientation>>({});
  const [dprOverride, setDprOverride] = useState<number | null>(null);
  const [colorScheme, setColorScheme] = useState<ColorScheme>('light');
  const [framed, setFramed] = useState(false);
  const [showFoldCrease, setShowFoldCrease] = useState(true);
  const [blockTrackers, setBlockTrackers] = useState(true);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [hideScrollbars, setHideScrollbars] = useState(true);
  const [waitMs, setWaitMs] = useState(600);
  const [selector, setSelector] = useState('main');
  const [selectorPadding, setSelectorPadding] = useState(0);
  const [clipRect, setClipRect] = useState<ClipRect>({ x: 0, y: 0, width: 800, height: 600 });
  const [showAdvanced, setShowAdvanced] = useState(false);

  // Capture session & history state
  const [capturing, setCapturing] = useState(false);
  const [cancellingJob, setCancellingJob] = useState(false);
  const [jobProgress, setJobProgress] = useState<CaptureJobState | null>(null);
  const [latestCaptures, setLatestCaptures] = useState<CaptureRecord[]>([]);
  const [activePreviewId, setActivePreviewId] = useState<string | null>(null);
  const [zoomMode, setZoomMode] = useState<'fit' | 'actual'>('fit');
  const [allCaptures, setAllCaptures] = useState<CaptureRecord[]>([]);
  const [totalCaptures, setTotalCaptures] = useState(0);
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; message: string } | null>(null);
  const [selectionNotice, setSelectionNotice] = useState<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      activeJobIdRef.current = null;
    };
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  useEffect(() => {
    api.setUnauthorizedHandler((msg) => {
      activeJobIdRef.current = null;
      cancelRequestedRef.current = false;
      setJobProgress(null);
      setCapturing(false);
      setCancellingJob(false);
      setAuthenticated(false);
      setBanner(null);
      setLockReason(msg || 'Your session expired or was locked. Enter your access token to continue.');
    });
    return () => {
      api.setUnauthorizedHandler(null);
    };
  }, []);

  const loadWorkspaceData = useCallback(async () => {
    try {
      const [catalog, history] = await Promise.all([api.getDevices(), api.listCaptures({ limit: 100 })]);
      if (!mountedRef.current) return;
      setCategories(catalog.categories);
      setPresets(catalog.presets);
      setPacks(catalog.packs);
      setAllCaptures(history.captures);
      setTotalCaptures(history.total);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      setBanner({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Unable to load devices and capture history.',
      });
    }
  }, []);

  useEffect(() => {
    let active = true;
    api
      .getAuthStatus()
      .then(async (status) => {
        if (!active) return;
        if (status.authenticated && status.csrfToken) {
          api.setCsrfToken(status.csrfToken);
          setAuthenticated(true);
          setLockReason(null);
          await loadWorkspaceData();
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setAuthChecked(true);
      });
    return () => {
      active = false;
    };
  }, [loadWorkspaceData]);

  useGSAP(
    () => {
      if (!authenticated || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const stageTarget = shellRef.current?.querySelector('.stage-animate');
      if (!stageTarget) return;
      gsap.fromTo(
        stageTarget,
        { opacity: 0, y: 10 },
        { opacity: 1, y: 0, duration: 0.3, ease: 'power2.out', clearProps: 'transform,opacity' },
      );
    },
    { scope: shellRef, dependencies: [authenticated, activePreviewId], revertOnUpdate: true },
  );

  const focusedDevice = useMemo(
    () => presets.find((p) => p.id === focusedDeviceId) ?? presets[0] ?? DEVICE_PRESETS[0]!,
    [focusedDeviceId, presets],
  );

  const focusedDeviceOrientation: Orientation = useMemo(
    () =>
      Object.hasOwn(deviceOrientations, focusedDevice.id)
        ? deviceOrientations[focusedDevice.id]!
        : orientation,
    [deviceOrientations, focusedDevice.id, orientation],
  );

  const activePreview = useMemo(
    () => latestCaptures.find((c) => c.id === activePreviewId) ?? latestCaptures[0] ?? null,
    [activePreviewId, latestCaptures],
  );

  const normalizedUrlInfo = useMemo(() => normalizeUrlInput(url), [url]);
  const isUrlLocalhost = useMemo(() => {
    if (normalizedUrlInfo.isLocalhost) return true;
    return /^(https?:\/\/)?(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(\/|$|\?|#)/i.test(url.trim());
  }, [normalizedUrlInfo.isLocalhost, url]);

  const urlResetKey = normalizedUrlInfo.valid ? normalizedUrlInfo.normalized : url.trim();
  const effectiveTargetUrl = normalizedUrlInfo.valid ? normalizedUrlInfo.normalized : url.trim();

  const toggleDevice = (id: string) => {
    setSelectedDeviceIds((prev) => {
      if (prev.includes(id)) {
        if (prev.length === 1) {
          setSelectionNotice('At least one screen must stay selected for capture.');
          return prev;
        }
        setSelectionNotice(null);
        return prev.filter((item) => item !== id);
      }
      setSelectionNotice(null);
      return [...prev, id];
    });
  };

  const toggleDeviceOrientation = (id: string) => {
    setDeviceOrientations((prev) => {
      const current = Object.hasOwn(prev, id) ? prev[id]! : orientation;
      const next: Orientation = current === 'portrait' ? 'landscape' : 'portrait';
      return { ...prev, [id]: next };
    });
  };

  const applyPack = (deviceIds: string[]) => {
    setSelectionNotice(null);
    setSelectedDeviceIds(deviceIds);
    if (deviceIds[0]) {
      setFocusedDeviceId(deviceIds[0]);
    }
  };

  const executeCaptureJobInternal = async (overrides?: {
    targetUrl?: string;
    targetUrls?: string[];
    overrideMode?: CaptureMode;
    overrideSelector?: string;
    overrideClip?: ClipRect;
    deviceIds?: string[];
  }): Promise<{ records: CaptureRecord[]; cancelled: boolean }> => {
    const targetMode = overrides?.overrideMode ?? mode;
    const ids = overrides?.deviceIds ?? selectedDeviceIds;

    let normalizedBatchUrls: string[] | undefined;
    let normalizedSingleUrl: string | undefined;

    if (overrides?.targetUrls && overrides.targetUrls.length > 0) {
      const checked: string[] = [];
      for (const raw of overrides.targetUrls) {
        const res = normalizeUrlInput(raw);
        if (!res.valid) {
          setBanner({
            kind: 'error',
            message: res.error ?? 'One of the selected site URLs is not valid for capture.',
          });
          return { records: [], cancelled: false };
        }
        checked.push(res.normalized);
      }
      normalizedBatchUrls = checked;
    } else {
      const rawTarget = overrides?.targetUrl ?? url;
      const urlCheck = normalizeUrlInput(rawTarget);
      if (!urlCheck.valid) {
        setBanner({
          kind: 'error',
          message: urlCheck.error ?? 'Please enter a valid web or localhost URL before capturing.',
        });
        return { records: [], cancelled: false };
      }
      if (!overrides?.targetUrl && urlCheck.normalized !== url) {
        setUrl(urlCheck.normalized);
      }
      normalizedSingleUrl = urlCheck.normalized;
    }

    if (ids.length === 0) {
      setBanner({ kind: 'error', message: 'Select at least one screen in the device bar.' });
      return { records: [], cancelled: false };
    }

    cancelRequestedRef.current = false;
    setCapturing(true);
    setCancellingJob(false);
    setBanner(null);

    try {
      const payload: CaptureJobPayload = {
        ...(normalizedBatchUrls ? { urls: normalizedBatchUrls } : { url: normalizedSingleUrl }),
        allowLocalhost,
        targets: ids.map((id) => ({
          deviceId: id,
          orientation: Object.hasOwn(deviceOrientations, id) ? deviceOrientations[id]! : orientation,
          dpr: dprOverride ?? undefined,
        })),
        orientation,
        deviceOrientations,
        mode: targetMode,
        format,
        quality,
        colorScheme,
        reducedMotion,
        blockTrackers,
        framed,
        showFoldCrease,
        selector: targetMode === 'selector' ? (overrides?.overrideSelector ?? selector) : undefined,
        selectorPadding,
        clip: targetMode === 'clip' ? (overrides?.overrideClip ?? clipRect) : undefined,
        waitMs,
        hideScrollbars,
      };

      const start = await api.startCaptureJob(payload);
      if (!mountedRef.current) return { records: [], cancelled: false };

      activeJobIdRef.current = start.jobId;
      let latestState: CaptureJobState = {
        id: start.jobId,
        status: 'queued',
        completedSteps: 0,
        totalSteps: start.totalSteps,
        results: [],
        errors: [],
      };
      setJobProgress(latestState);

      if (cancelRequestedRef.current) {
        setCancellingJob(true);
        const cancelRes = await api.cancelCaptureJob(start.jobId).catch(() => null);
        if (cancelRes && mountedRef.current) {
          latestState = cancelRes;
          setJobProgress(cancelRes);
        }
      }

      while (
        mountedRef.current &&
        activeJobIdRef.current === start.jobId &&
        latestState.status !== 'completed' &&
        latestState.status !== 'failed' &&
        latestState.status !== 'cancelled'
      ) {
        await sleepMs(POLL_INTERVAL_MS);
        if (!mountedRef.current || activeJobIdRef.current !== start.jobId) break;

        latestState = await api.getCaptureJob(start.jobId);
        if (!mountedRef.current || activeJobIdRef.current !== start.jobId) break;

        setJobProgress(latestState);

        if (
          latestState.status === 'completed' ||
          latestState.status === 'failed' ||
          latestState.status === 'cancelled'
        ) {
          break;
        }
      }

      if (!mountedRef.current || activeJobIdRef.current !== start.jobId) {
        return { records: latestState.results, cancelled: latestState.status === 'cancelled' };
      }

      if (latestState.results.length > 0) {
        setLatestCaptures(latestState.results);
        setActivePreviewId(latestState.results[0]?.id ?? null);
        setAllCaptures((prev) => {
          const freshIds = new Set(latestState.results.map((r) => r.id));
          return [...latestState.results, ...prev.filter((p) => !freshIds.has(p.id))];
        });
        setTotalCaptures((prev) => prev + latestState.results.length);
      }

      if (latestState.status === 'cancelled') {
        setBanner({
          kind: 'success',
          message: `Capture cancelled. Saved ${latestState.results.length} of ${latestState.totalSteps} screen${
            latestState.totalSteps === 1 ? '' : 's'
          }.`,
        });
      } else if (latestState.results.length > 0) {
        setBanner({
          kind: 'success',
          message: `Captured ${latestState.results.length} high-resolution asset${
            latestState.results.length > 1 ? 's' : ''
          }${latestState.errors.length > 0 ? ` (${latestState.errors.length} failed)` : ''}.`,
        });
      } else if (latestState.errors.length > 0) {
        setBanner({
          kind: 'error',
          message: latestState.errors[0]?.message ?? 'Capture failed.',
        });
      } else {
        setBanner({
          kind: 'error',
          message: 'Capture finished without generating any files.',
        });
      }

      return { records: latestState.results, cancelled: latestState.status === 'cancelled' };
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        return { records: [], cancelled: false };
      }
      setBanner({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Capture request failed.',
      });
      return { records: [], cancelled: false };
    } finally {
      activeJobIdRef.current = null;
      cancelRequestedRef.current = false;
      if (mountedRef.current) {
        setCapturing(false);
        setCancellingJob(false);
        setJobProgress(null);
      }
    }
  };

  const executeCapture = async (overrides?: {
    targetUrl?: string;
    overrideMode?: CaptureMode;
    overrideSelector?: string;
    overrideClip?: ClipRect;
    deviceIds?: string[];
  }): Promise<CaptureRecord[]> => {
    const res = await executeCaptureJobInternal(overrides);
    return res.records;
  };

  const handleCancelCapture = async () => {
    if (cancellingJob) return;
    cancelRequestedRef.current = true;
    const jobId = activeJobIdRef.current;
    if (!jobId) {
      if (capturing) {
        setCancellingJob(true);
      }
      return;
    }
    setCancellingJob(true);
    try {
      const state = await api.cancelCaptureJob(jobId);
      if (mountedRef.current) {
        setJobProgress(state);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      setBanner({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Unable to cancel capture job.',
      });
      setCancellingJob(false);
    }
  };

  const handleUrlFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const urlCheck = normalizeUrlInput(url);
    if (!urlCheck.valid) {
      setBanner({
        kind: 'error',
        message: urlCheck.error ?? 'Enter a valid website URL before capturing.',
      });
      return;
    }
    if (urlCheck.normalized !== url) {
      setUrl(urlCheck.normalized);
    }
    if (activeTab !== 'studio') {
      setActiveTab('studio');
    }
    void executeCapture({ targetUrl: urlCheck.normalized });
  };

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % WORKSPACE_TABS.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + WORKSPACE_TABS.length) % WORKSPACE_TABS.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = WORKSPACE_TABS.length - 1;
    if (nextIdx === null) return;
    e.preventDefault();
    const targetTab = WORKSPACE_TABS[nextIdx];
    if (!targetTab) return;
    setActiveTab(targetTab.id);
    const tabEl = document.getElementById(`tab-${targetTab.id}`);
    tabEl?.focus();
  };

  const handleCreateCustomPreset = async (input: CreateCustomPresetInput) => {
    const res = await api.createCustomPreset(input);
    setPresets((prev) => [...prev, res.preset]);
    setSelectedDeviceIds((prev) => [...prev, res.preset.id]);
    setFocusedDeviceId(res.preset.id);
    setSelectionNotice(null);
  };

  const handleDeleteCustomPreset = async (id: string) => {
    try {
      await api.deleteCustomPreset(id);
      setPresets((prev) => prev.filter((p) => p.id !== id));
      setSelectedDeviceIds((prev) => {
        const next = prev.filter((item) => item !== id);
        return next.length > 0 ? next : ['iphone-fold-unfolded'];
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      setBanner({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Unable to delete custom screen.',
      });
    }
  };

  const handleDeleteCapture = async (id: string) => {
    try {
      await api.deleteCapture(id);
      setAllCaptures((prev) => prev.filter((c) => c.id !== id));
      setLatestCaptures((prev) => prev.filter((c) => c.id !== id));
      setTotalCaptures((prev) => Math.max(0, prev - 1));
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      setBanner({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Unable to delete capture.',
      });
      throw err;
    }
  };

  const handleExportLatestZip = async () => {
    if (latestCaptures.length === 0) return;
    try {
      const blob = await api.exportZip(latestCaptures.map((c) => c.id));
      triggerBlobDownload(blob, `screnner-session-${Date.now()}.zip`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      setBanner({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Unable to export ZIP archive.',
      });
    }
  };

  const handleLogout = async () => {
    await api.logout().catch(() => undefined);
    api.setCsrfToken('');
    activeJobIdRef.current = null;
    cancelRequestedRef.current = false;
    setJobProgress(null);
    setCapturing(false);
    setLockReason('Session locked. Enter your access token to continue.');
    setAuthenticated(false);
  };

  if (!authChecked) {
    return (
      <div className="min-h-screen w-full bg-[var(--bg-base)] flex items-center justify-center">
        <div className="flex items-center gap-2 font-mono-tech text-xs text-[var(--text-secondary)]">
          <Loader2 className="w-4 h-4 animate-spin text-[var(--accent)]" aria-hidden="true" />
          <span>Starting private session...</span>
        </div>
      </div>
    );
  }

  if (!authenticated) {
    return (
      <UnlockScreen
        reason={lockReason}
        onUnlocked={async () => {
          setLockReason(null);
          setAuthenticated(true);
          await loadWorkspaceData();
        }}
      />
    );
  }

  const effectiveDprForFocus = dprOverride ?? focusedDevice.defaultDpr;
  const completedSteps = jobProgress?.completedSteps ?? 0;
  const totalSteps = Math.max(1, jobProgress?.totalSteps ?? selectedDeviceIds.length);
  const progressPct = Math.min(100, Math.round((completedSteps / totalSteps) * 100));

  return (
    <div
      ref={shellRef}
      className="min-h-screen w-full lg:h-screen lg:overflow-hidden flex flex-col studio-container bg-[var(--bg-base)] text-[var(--text-primary)]"
    >
      {/* TOP ARCHITECTURAL COMMAND HEADER */}
      <header className="shrink-0 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)] px-3 sm:px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 min-w-0">
        {/* Brand */}
        <div className="flex items-center gap-3 shrink-0">
          <div className="w-8 h-8 bg-[var(--bg-base)] border border-[var(--accent)] flex items-center justify-center shrink-0">
            <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" aria-hidden="true">
              <path d="M4 9V4H9M15 4H20V9M20 15V20H15M9 20H4V15" stroke="var(--accent)" strokeWidth="2" />
              <line
                x1="12"
                y1="6"
                x2="12"
                y2="18"
                stroke="var(--text-primary)"
                strokeWidth="1.5"
                strokeDasharray="2 2"
              />
            </svg>
          </div>
          <div>
            <div className="text-sm font-bold tracking-tight leading-none">SCRENNER</div>
            <div className="font-mono-tech text-[10px] text-[var(--text-muted)] tracking-wider uppercase mt-0.5">
              Responsive Capture Studio
            </div>
          </div>
        </div>

        {/* Persistent Target URL Input + Localhost Gate + Cross-Tab Capture CTA */}
        <form
          noValidate
          onSubmit={handleUrlFormSubmit}
          className="basis-full md:basis-0 grow shrink min-w-0 md:w-auto md:min-w-[260px] max-w-2xl flex flex-wrap md:flex-nowrap items-center gap-2"
        >
          <div className="relative basis-full md:basis-0 grow shrink min-w-0 md:min-w-[180px]">
            <label htmlFor="target-url-input" className="sr-only">
              Website URL
            </label>
            <Globe
              className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              id="target-url-input"
              type="url"
              aria-label="Website URL"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.com"
              className="w-full pl-9 pr-3 py-2 bg-[var(--bg-base)] border border-[var(--border-strong)] text-xs font-mono-tech text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
            />
          </div>

          <button
            type="button"
            onClick={() => setAllowLocalhost((v) => !v)}
            aria-pressed={allowLocalhost}
            title="Allow capturing local dev servers (localhost or 127.0.0.1). Private network and cloud metadata addresses remain blocked."
            className={`px-2.5 py-2 border text-[11px] font-mono-tech font-semibold whitespace-nowrap flex items-center gap-1.5 cursor-pointer transition-colors ${
              allowLocalhost
                ? 'bg-[var(--bg-elevated)] border-[var(--status-safe)] text-[var(--status-safe)]'
                : isUrlLocalhost
                  ? 'bg-[var(--bg-elevated)] border-[var(--status-warn)] text-[var(--status-warn)]'
                  : 'bg-[var(--bg-base)] border-[var(--border-strong)] text-[var(--text-muted)] hover:text-[var(--text-primary)]'
            }`}
          >
            {allowLocalhost ? (
              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{allowLocalhost ? 'Localhost On' : 'Localhost Off'}</span>
          </button>

          <button
            type="submit"
            disabled={capturing}
            className="px-4 py-2 bg-[var(--accent)] hover:bg-[var(--accent-hover)] disabled:opacity-50 text-[var(--accent-ink)] text-xs font-bold whitespace-nowrap flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            {capturing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Camera className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{capturing ? 'Capturing...' : `Capture (${selectedDeviceIds.length})`}</span>
          </button>
        </form>

        {/* Workspace Navigation & Utility */}
        <div className="flex items-center gap-1.5 min-w-0 max-w-full">
          <nav
            aria-label="Workspace modes"
            role="tablist"
            className="flex items-center bg-[var(--bg-base)] border border-[var(--border-subtle)] p-0.5 overflow-x-auto no-scrollbar max-w-full"
          >
            {WORKSPACE_TABS.map((tab, idx) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  id={`tab-${tab.id}`}
                  role="tab"
                  aria-selected={isActive}
                  aria-controls={`tabpanel-${tab.id}`}
                  aria-label={tab.label}
                  tabIndex={isActive ? 0 : -1}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  onKeyDown={(e) => handleTabKeyDown(e, idx)}
                  className={`px-2.5 py-1.5 text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'bg-[var(--accent)] text-[var(--accent-ink)] font-semibold'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span className="hidden sm:inline">{tab.label}</span>
                  {tab.id === 'gallery' && (
                    <>
                      {' '}
                      <span aria-hidden="true" className="hidden md:inline font-mono-tech text-[10px] opacity-80">
                        ({totalCaptures})
                      </span>
                    </>
                  )}
                </button>
              );
            })}
          </nav>

          <button
            type="button"
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            title={`Switch to ${theme === 'dark' ? 'Light Drafting' : 'Dark Studio'} theme`}
            aria-label="Toggle color theme"
            className="p-2 bg-[var(--bg-base)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer shrink-0"
          >
            {theme === 'dark' ? (
              <Sun className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <Moon className="w-3.5 h-3.5" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={() => void handleLogout()}
            title="Lock local SCRENNER session"
            aria-label="Lock session"
            className="p-2 bg-[var(--bg-base)] border border-[var(--border-subtle)] hover:border-[var(--status-danger)] text-[var(--text-secondary)] hover:text-[var(--status-danger)] cursor-pointer shrink-0"
          >
            <Lock className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      </header>

      {/* RESPONSIVE MEDIA BAR (visible in Studio, Region, and Crawler modes) */}
      {(activeTab === 'studio' || activeTab === 'region' || activeTab === 'crawler') && (
        <ResponsiveMediaBar
          categories={categories}
          presets={presets}
          packs={packs}
          selectedIds={selectedDeviceIds}
          focusedDeviceId={focusedDevice.id}
          orientation={orientation}
          deviceOrientations={deviceOrientations}
          dprOverride={dprOverride}
          selectionNotice={selectionNotice}
          onDismissSelectionNotice={() => setSelectionNotice(null)}
          onToggleDevice={toggleDevice}
          onFocusDevice={setFocusedDeviceId}
          onToggleDeviceOrientation={toggleDeviceOrientation}
          onApplyPack={applyPack}
          onCreateCustomPreset={handleCreateCustomPreset}
          onDeleteCustomPreset={handleDeleteCustomPreset}
        />
      )}

      {/* Proactive Cross-Tab Localhost Notice (hidden when error banner already shows recovery button) */}
      {isUrlLocalhost && !allowLocalhost && banner?.kind !== 'error' && (
        <div
          role="status"
          className="px-4 py-2 bg-[var(--bg-elevated)] border-b border-[var(--status-warn)] text-xs flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2 text-[var(--text-primary)]">
            <ShieldAlert className="w-4 h-4 text-[var(--status-warn)] shrink-0" aria-hidden="true" />
            <span>Localhost capture is off. Enable it to capture or inspect local development servers.</span>
          </div>
          <button
            type="button"
            onClick={() => {
              setAllowLocalhost(true);
              setBanner(null);
            }}
            className="px-2.5 py-1 bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-ink)] font-semibold text-[11px] cursor-pointer"
          >
            Enable Localhost Mode
          </button>
        </div>
      )}

      {/* Status / Error Banner */}
      {banner && (
        <div
          role={banner.kind === 'error' ? 'alert' : 'status'}
          className={`px-4 py-2 border-b text-xs flex flex-wrap items-center justify-between gap-3 ${
            banner.kind === 'error'
              ? 'bg-[var(--bg-elevated)] border-[var(--status-danger)] text-[var(--text-primary)]'
              : 'bg-[var(--bg-elevated)] border-[var(--status-safe)] text-[var(--text-primary)]'
          }`}
        >
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            {banner.kind === 'error' ? (
              <AlertCircle className="w-4 h-4 text-[var(--status-danger)] shrink-0" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-[var(--status-safe)] shrink-0" aria-hidden="true" />
            )}
            <span className="break-words min-w-0">{banner.message}</span>
            {banner.kind === 'error' && isUrlLocalhost && !allowLocalhost && (
              <button
                type="button"
                onClick={() => {
                  setAllowLocalhost(true);
                  setBanner(null);
                }}
                className="ml-1 px-2 py-0.5 bg-[var(--accent)] text-[var(--accent-ink)] font-semibold text-[11px] cursor-pointer"
              >
                Enable Localhost Mode
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => setBanner(null)}
            className="font-mono-tech text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            DISMISS
          </button>
        </div>
      )}

      {/* TABPANEL 1: STUDIO WORKSPACE */}
      <div
        id="tabpanel-studio"
        role="tabpanel"
        aria-labelledby="tab-studio"
        hidden={activeTab !== 'studio'}
        className={activeTab === 'studio' ? 'flex-1 flex flex-col lg:flex-row min-h-0 min-w-0' : 'hidden'}
      >
        {/* Center Capture Stage */}
        <main className="flex-1 flex flex-col min-h-[360px] lg:min-h-0 min-w-0">
          {/* Stage sub-bar when captures exist */}
          {latestCaptures.length > 0 && (
            <div className="px-3 sm:px-4 py-2 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 min-w-0">
              <div className="flex items-center gap-1 overflow-x-auto max-w-full">
                {latestCaptures.map((cap) => (
                  <button
                    key={cap.id}
                    type="button"
                    onClick={() => setActivePreviewId(cap.id)}
                    className={`px-2.5 py-1 text-xs font-mono-tech border cursor-pointer whitespace-nowrap ${
                      activePreview?.id === cap.id
                        ? 'bg-[var(--bg-elevated)] border-[var(--accent)] text-[var(--text-primary)] font-semibold'
                        : 'bg-[var(--bg-base)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {cap.deviceName} ({cap.outputWidth}×{cap.outputHeight})
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => setZoomMode((z) => (z === 'fit' ? 'actual' : 'fit'))}
                  className="px-2.5 py-1 text-xs font-mono-tech border border-[var(--border-strong)] bg-[var(--bg-base)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center gap-1 cursor-pointer"
                >
                  {zoomMode === 'fit' ? (
                    <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <ZoomOut className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>{zoomMode === 'fit' ? '100% Pixels' : 'Fit Canvas'}</span>
                </button>
                {activePreview && (
                  <a
                    href={`/api/captures/${activePreview.id}/file?download=1`}
                    className="px-2.5 py-1 text-xs font-semibold bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[var(--text-primary)] flex items-center gap-1 no-underline"
                  >
                    <Download className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                    <span>Save {activePreview.format.toUpperCase()}</span>
                  </a>
                )}
                {latestCaptures.length > 1 && (
                  <button
                    type="button"
                    onClick={() => void handleExportLatestZip()}
                    className="px-2.5 py-1 text-xs font-semibold bg-[var(--accent)] text-[var(--accent-ink)] flex items-center gap-1 cursor-pointer"
                  >
                    <Archive className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>ZIP ({latestCaptures.length})</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Stage Canvas */}
          <div className="flex-1 canvas-drafting-grid overflow-auto p-4 sm:p-6 flex items-start justify-center min-w-0">
            {capturing ? (
              <div className="my-auto bg-[var(--bg-surface)] border border-[var(--accent)] p-6 sm:p-8 text-center w-full max-w-md space-y-4">
                <Loader2 className="w-8 h-8 animate-spin text-[var(--accent)] mx-auto" aria-hidden="true" />
                <div>
                  <div className="text-sm font-semibold text-[var(--text-primary)]">
                    Rendering High-Resolution Capture
                  </div>
                  <p className="font-mono-tech text-[11px] text-[var(--text-secondary)] mt-1">
                    {jobProgress?.currentDeviceName
                      ? `Capturing ${jobProgress.currentDeviceName} (${completedSteps} of ${totalSteps})`
                      : `Step ${completedSteps} of ${totalSteps} · ${mode.toUpperCase()}`}
                  </p>
                </div>

                <div className="space-y-1.5">
                  <div
                    role="progressbar"
                    aria-label="Capture progress"
                    aria-valuemin={0}
                    aria-valuemax={totalSteps}
                    aria-valuenow={completedSteps}
                    className="w-full h-2 bg-[var(--bg-base)] border border-[var(--border-subtle)] overflow-hidden"
                  >
                    <div
                      className="h-full bg-[var(--accent)] transition-all duration-200"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between font-mono-tech text-[10px] text-[var(--text-muted)]">
                    <span>
                      {completedSteps} / {totalSteps} screen{totalSteps === 1 ? '' : 's'}
                    </span>
                    <span>{progressPct}%</span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => void handleCancelCapture()}
                  disabled={cancellingJob}
                  className="px-4 py-2 text-xs font-semibold border border-[var(--status-danger)] text-[var(--status-danger)] hover:bg-[var(--bg-elevated)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{cancellingJob ? 'Cancelling...' : 'Cancel Capture'}</span>
                </button>
              </div>
            ) : activePreview ? (
              <div className="stage-animate flex flex-col items-center gap-3 max-w-full">
                {activePreview.format === 'pdf' ? (
                  <div className="bg-[var(--bg-surface)] border border-[var(--border-strong)] p-8 sm:p-10 text-center max-w-full">
                    <FileText className="w-10 h-10 text-[var(--accent)] mx-auto mb-3" aria-hidden="true" />
                    <div className="text-sm font-semibold">{activePreview.deviceName} Vector PDF Ready</div>
                    <div className="font-mono-tech text-xs text-[var(--text-secondary)] mt-1">
                      {formatBytes(activePreview.fileSize)} · {activePreview.durationMs} ms
                    </div>
                    <a
                      href={`/api/captures/${activePreview.id}/file?download=1`}
                      className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-semibold no-underline"
                    >
                      <Download className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Download PDF</span>
                    </a>
                  </div>
                ) : (
                  <img
                    src={`/api/captures/${activePreview.id}/file`}
                    alt={`${activePreview.deviceName} screenshot`}
                    className={`border border-[var(--border-strong)] bg-[var(--bg-surface)] ${
                      zoomMode === 'fit' ? 'max-w-full h-auto' : 'max-w-none'
                    }`}
                  />
                )}
                <div className="w-full max-w-3xl px-3 py-2 bg-[var(--bg-surface)] border border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 font-mono-tech text-[11px] text-[var(--text-secondary)]">
                  <span>
                    Output:{' '}
                    <strong className="text-[var(--text-primary)]">
                      {activePreview.outputWidth}×{activePreview.outputHeight} px
                    </strong>{' '}
                    (@{activePreview.dpr}x)
                  </span>
                  <span>Size: {formatBytes(activePreview.fileSize)}</span>
                  <span>Time: {activePreview.durationMs} ms</span>
                  <span title={activePreview.sha256}>Checksum: {activePreview.sha256.slice(0, 14)}...</span>
                </div>
              </div>
            ) : (
              <div className="my-auto w-full min-w-0">
                <ViewportSchematic
                  device={focusedDevice}
                  orientation={focusedDeviceOrientation}
                  dpr={effectiveDprForFocus}
                  showFoldCrease={showFoldCrease}
                  selectedCount={selectedDeviceIds.length}
                />
              </div>
            )}
          </div>
        </main>

        {/* Right Precision Inspector Panel */}
        <aside className="w-full lg:w-80 shrink-0 bg-[var(--bg-surface)] border-t lg:border-t-0 lg:border-l border-[var(--border-subtle)] p-4 lg:overflow-y-auto space-y-5 min-w-0">
          {/* Capture Area */}
          <div>
            <div className="text-[11px] font-mono-tech uppercase tracking-wider text-[var(--text-muted)] mb-2">
              Capture Area
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  { id: 'viewport', label: 'Viewport' },
                  { id: 'fullpage', label: 'Full Page' },
                  { id: 'selector', label: 'CSS Part' },
                  { id: 'clip', label: 'Custom Rect' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setMode(item.id)}
                  className={`py-2 px-2.5 text-xs font-medium border cursor-pointer transition-colors ${
                    mode === item.id
                      ? 'bg-[var(--accent)] text-[var(--accent-ink)] border-[var(--accent)] font-semibold'
                      : 'bg-[var(--bg-base)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>

            {mode === 'selector' && (
              <div className="mt-3 space-y-2 p-3 bg-[var(--bg-base)] border border-[var(--border-subtle)]">
                <label
                  htmlFor="selector-input"
                  className="block text-[11px] font-mono-tech uppercase text-[var(--text-secondary)]"
                >
                  Page Element Selector
                </label>
                <input
                  id="selector-input"
                  type="text"
                  value={selector}
                  onChange={(e) => setSelector(e.target.value)}
                  placeholder="header, #pricing, .hero"
                  className="w-full px-2.5 py-1.5 bg-[var(--bg-surface)] border border-[var(--border-strong)] font-mono-tech text-xs"
                />
                <div className="flex items-center justify-between gap-2 text-[11px] font-mono-tech text-[var(--text-muted)]">
                  <label htmlFor="selector-padding-range">Extra Margin: {selectorPadding}px</label>
                  <input
                    id="selector-padding-range"
                    type="range"
                    min={0}
                    max={80}
                    step={4}
                    value={selectorPadding}
                    onChange={(e) => setSelectorPadding(Number(e.target.value))}
                    className="w-28 accent-[var(--accent)]"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('region')}
                  className="w-full py-1.5 text-[11px] font-mono-tech border border-[var(--accent)] text-[var(--accent)] hover:bg-[var(--bg-elevated)] cursor-pointer"
                >
                  Open Visual Region Picker
                </button>
              </div>
            )}

            {mode === 'clip' && (
              <div className="mt-3 space-y-2 p-3 bg-[var(--bg-base)] border border-[var(--border-subtle)]">
                <div className="grid grid-cols-2 gap-2">
                  {(['x', 'y', 'width', 'height'] as const).map((field) => (
                    <div key={field}>
                      <label
                        htmlFor={`clip-${field}-input`}
                        className="block text-[10px] font-mono-tech uppercase text-[var(--text-muted)]"
                      >
                        {field} (px)
                      </label>
                      <input
                        id={`clip-${field}-input`}
                        type="number"
                        min={field === 'width' || field === 'height' ? 10 : 0}
                        value={clipRect[field]}
                        onChange={(e) =>
                          setClipRect((prev) => ({ ...prev, [field]: Number(e.target.value) || 0 }))
                        }
                        className="w-full px-2 py-1 bg-[var(--bg-surface)] border border-[var(--border-strong)] font-mono-tech text-xs"
                      />
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('region')}
                  className="w-full py-1.5 text-[11px] font-mono-tech border border-[var(--accent)] text-[var(--accent)] hover:bg-[var(--bg-elevated)] cursor-pointer"
                >
                  Draw Crop Visually on Page
                </button>
              </div>
            )}
          </div>

          {/* Size & Format */}
          <div className="border-t border-[var(--border-subtle)] pt-4 space-y-3">
            <div className="text-[11px] font-mono-tech uppercase tracking-wider text-[var(--text-muted)]">
              Size &amp; File Format
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-[var(--text-secondary)]">Default Orientation</span>
              <button
                type="button"
                onClick={() => setOrientation((o) => (o === 'portrait' ? 'landscape' : 'portrait'))}
                className="px-3 py-1.5 bg-[var(--bg-base)] border border-[var(--border-strong)] font-mono-tech text-xs flex items-center gap-1.5 cursor-pointer"
              >
                <RotateCw className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
                <span className="uppercase">{orientation}</span>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label
                  htmlFor="capture-format-select"
                  className="block text-[11px] font-mono-tech uppercase text-[var(--text-muted)] mb-1"
                >
                  Format
                </label>
                <select
                  id="capture-format-select"
                  value={format}
                  onChange={(e) => setFormat(e.target.value as ImageFormat)}
                  className="w-full px-2.5 py-1.5 bg-[var(--bg-base)] border border-[var(--border-strong)] font-mono-tech text-xs"
                >
                  <option value="png">PNG Lossless</option>
                  <option value="webp">WebP High-Res</option>
                  <option value="jpeg">JPEG</option>
                  <option value="pdf">Vector PDF</option>
                </select>
              </div>
              <div>
                <label
                  htmlFor="color-scheme-select"
                  className="block text-[11px] font-mono-tech uppercase text-[var(--text-muted)] mb-1"
                >
                  Site Theme
                </label>
                <select
                  id="color-scheme-select"
                  value={colorScheme}
                  onChange={(e) => setColorScheme(e.target.value as ColorScheme)}
                  className="w-full px-2.5 py-1.5 bg-[var(--bg-base)] border border-[var(--border-strong)] font-mono-tech text-xs"
                >
                  <option value="light">Light Mode</option>
                  <option value="dark">Dark Mode</option>
                  <option value="no-preference">Default</option>
                </select>
              </div>
            </div>

            {(format === 'webp' || format === 'jpeg') && (
              <div>
                <div className="flex justify-between text-[11px] font-mono-tech text-[var(--text-secondary)] mb-1">
                  <label htmlFor="capture-quality-range">Image Quality</label>
                  <span>{quality}%</span>
                </div>
                <input
                  id="capture-quality-range"
                  type="range"
                  min={60}
                  max={100}
                  value={quality}
                  onChange={(e) => setQuality(Number(e.target.value))}
                  className="w-full accent-[var(--accent)]"
                />
              </div>
            )}
          </div>

          {/* Primary Visual & Privacy Toggles */}
          <div className="border-t border-[var(--border-subtle)] pt-4 space-y-2.5">
            <div className="text-[11px] font-mono-tech uppercase tracking-wider text-[var(--text-muted)]">
              Capture Options
            </div>

            {(
              [
                {
                  id: 'toggle-framed',
                  label: 'Architectural Device Frame',
                  checked: framed,
                  onChange: setFramed,
                },
                {
                  id: 'toggle-fold-crease',
                  label: 'Show Fold Hinge Crease',
                  checked: showFoldCrease,
                  onChange: setShowFoldCrease,
                },
                {
                  id: 'toggle-block-trackers',
                  label: 'Block Ad Trackers & Telemetry',
                  checked: blockTrackers,
                  onChange: setBlockTrackers,
                },
              ] as const
            ).map((toggle) => (
              <label
                key={toggle.id}
                htmlFor={toggle.id}
                className="flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)] cursor-pointer select-none"
              >
                <span>{toggle.label}</span>
                <input
                  id={toggle.id}
                  type="checkbox"
                  checked={toggle.checked}
                  onChange={(e) => toggle.onChange(e.target.checked)}
                  className="w-4 h-4 accent-[var(--accent)]"
                />
              </label>
            ))}
          </div>

          {/* Progressive Disclosure: Advanced Options */}
          <div className="border-t border-[var(--border-subtle)] pt-3">
            <button
              type="button"
              aria-expanded={showAdvanced}
              aria-controls="advanced-options-panel"
              onClick={() => setShowAdvanced((v) => !v)}
              className="w-full flex items-center justify-between text-[11px] font-mono-tech uppercase tracking-wider text-[var(--text-secondary)] hover:text-[var(--text-primary)] py-1 cursor-pointer"
            >
              <span>Advanced Options</span>
              {showAdvanced ? (
                <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </button>

            {showAdvanced && (
              <div id="advanced-options-panel" className="mt-3 space-y-3">
                <div>
                  <div className="flex items-center justify-between text-xs mb-1.5">
                    <span className="text-[var(--text-secondary)]">Pixel Sharpness (DPR)</span>
                    <span className="font-mono-tech text-[11px] text-[var(--accent)]">
                      {dprOverride ? `${dprOverride}x` : 'Device Default'}
                    </span>
                  </div>
                  <div className="grid grid-cols-5 gap-1">
                    {[
                      { label: 'Auto', val: null },
                      { label: '1x', val: 1 },
                      { label: '2x', val: 2 },
                      { label: '3x', val: 3 },
                      { label: '4x', val: 4 },
                    ].map((opt) => (
                      <button
                        key={opt.label}
                        type="button"
                        onClick={() => setDprOverride(opt.val)}
                        className={`py-1.5 text-xs font-mono-tech border cursor-pointer ${
                          dprOverride === opt.val
                            ? 'bg-[var(--accent)] text-[var(--accent-ink)] border-[var(--accent)] font-semibold'
                            : 'bg-[var(--bg-base)] text-[var(--text-secondary)] border-[var(--border-subtle)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <div className="flex justify-between text-[11px] font-mono-tech text-[var(--text-secondary)] mb-1">
                    <label htmlFor="wait-ms-range">Wait Before Capture</label>
                    <span>{waitMs} ms</span>
                  </div>
                  <input
                    id="wait-ms-range"
                    type="range"
                    min={0}
                    max={5000}
                    step={200}
                    value={waitMs}
                    onChange={(e) => setWaitMs(Number(e.target.value))}
                    className="w-full accent-[var(--accent)]"
                  />
                </div>

                <label
                  htmlFor="toggle-hide-scrollbars"
                  className="flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)] cursor-pointer select-none"
                >
                  <span>Hide Page Scrollbars</span>
                  <input
                    id="toggle-hide-scrollbars"
                    type="checkbox"
                    checked={hideScrollbars}
                    onChange={(e) => setHideScrollbars(e.target.checked)}
                    className="w-4 h-4 accent-[var(--accent)]"
                  />
                </label>

                <label
                  htmlFor="toggle-reduced-motion"
                  className="flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)] cursor-pointer select-none"
                >
                  <span>Reduce Page Motion</span>
                  <input
                    id="toggle-reduced-motion"
                    type="checkbox"
                    checked={reducedMotion}
                    onChange={(e) => setReducedMotion(e.target.checked)}
                    className="w-4 h-4 accent-[var(--accent)]"
                  />
                </label>
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* TABPANEL 2: REGION PICKER (mounted while authenticated to preserve state across tabs; resets on URL change) */}
      <main
        id="tabpanel-region"
        role="tabpanel"
        aria-labelledby="tab-region"
        hidden={activeTab !== 'region'}
        className={activeTab === 'region' ? 'flex-1 flex flex-col min-h-0 min-w-0' : 'hidden'}
      >
        <RegionPicker
          key={`region-${urlResetKey}`}
          url={effectiveTargetUrl}
          allowLocalhost={allowLocalhost}
          focusedDevice={focusedDevice}
          orientation={focusedDeviceOrientation}
          colorScheme={colorScheme}
          blockTrackers={blockTrackers}
          capturing={capturing}
          onCaptureRegion={async (payload) => {
            const results = await executeCapture({
              overrideMode: payload.mode,
              overrideSelector: payload.selector,
              overrideClip: payload.clip,
              deviceIds: [focusedDevice.id],
            });
            if (results.length > 0) {
              setActiveTab('studio');
            }
          }}
        />
      </main>

      {/* TABPANEL 3: FULL SITE CRAWLER (mounted while authenticated to preserve state across tabs; resets on URL change) */}
      <main
        id="tabpanel-crawler"
        role="tabpanel"
        aria-labelledby="tab-crawler"
        hidden={activeTab !== 'crawler'}
        className={activeTab === 'crawler' ? 'flex-1 flex flex-col min-h-0 min-w-0' : 'hidden'}
      >
        <SiteCrawlerPanel
          key={`crawler-${urlResetKey}`}
          rootUrl={effectiveTargetUrl}
          allowLocalhost={allowLocalhost}
          selectedDeviceIds={selectedDeviceIds}
          jobProgress={jobProgress}
          capturing={capturing}
          cancelling={cancellingJob}
          onBatchCaptureUrl={(targetUrl) =>
            executeCapture({
              targetUrl,
              overrideMode: mode === 'viewport' || mode === 'fullpage' ? mode : 'fullpage',
            })
          }
          onBatchCaptureUrls={(targetUrls) =>
            executeCaptureJobInternal({
              targetUrls,
              overrideMode: mode === 'viewport' || mode === 'fullpage' ? mode : 'fullpage',
            })
          }
          onCancelBatch={handleCancelCapture}
          onBatchComplete={(records, cancelled) => {
            if (!cancelled && records.length > 0) {
              setLatestCaptures(records);
              setActivePreviewId(records[0]?.id ?? null);
              setActiveTab('gallery');
            }
          }}
        />
      </main>

      {/* TABPANEL 4: GALLERY */}
      {activeTab === 'gallery' && (
        <main
          id="tabpanel-gallery"
          role="tabpanel"
          aria-labelledby="tab-gallery"
          className="flex-1 flex flex-col min-h-0 min-w-0"
        >
          <GalleryPanel
            captures={allCaptures}
            totalCaptures={totalCaptures}
            onTotalChange={setTotalCaptures}
            onRefresh={async () => {
              try {
                const res = await api.listCaptures({ limit: 100 });
                setAllCaptures(res.captures);
                setTotalCaptures(res.total);
              } catch (err) {
                if (err instanceof ApiError && err.status === 401) return;
                setBanner({
                  kind: 'error',
                  message: err instanceof Error ? err.message : 'Unable to refresh gallery.',
                });
                throw err;
              }
            }}
            onDelete={handleDeleteCapture}
          />
        </main>
      )}

      {/* TABPANEL 5: SECURITY CENTER */}
      {activeTab === 'security' && (
        <main
          id="tabpanel-security"
          role="tabpanel"
          aria-labelledby="tab-security"
          className="flex-1 flex flex-col min-h-0 min-w-0"
        >
          <SecurityCenter
            onRotated={() => {
              setBanner({ kind: 'success', message: 'Session secret rotated and previous sessions revoked.' });
            }}
            onPurged={async () => {
              setAllCaptures([]);
              setTotalCaptures(0);
              setLatestCaptures([]);
              setActivePreviewId(null);
              setBanner({ kind: 'success', message: 'All local screenshots and metadata purged.' });
            }}
            onLogout={handleLogout}
          />
        </main>
      )}
    </div>
  );
}
