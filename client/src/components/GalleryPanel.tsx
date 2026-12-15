import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import {
  AlertCircle,
  Archive,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Download,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { CaptureRecord } from '@shared/schemas';
import { api, ApiError, formatBytes, triggerBlobDownload } from '../lib/api';

gsap.registerPlugin(useGSAP);

const PAGE_SIZE = 24;

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

interface GalleryPanelProps {
  captures: CaptureRecord[];
  totalCaptures?: number;
  onTotalChange?: (total: number) => void;
  onRefresh: () => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

interface ServerPageState {
  queryKey: string;
  capturesSignature: string;
  captures: CaptureRecord[];
  total: number;
  offset: number;
  limit: number;
}

function trapTabKey(e: KeyboardEvent, panel: HTMLElement | null): void {
  if (e.key !== 'Tab' || !panel) return;
  const focusables = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.hasAttribute('disabled') && el.getAttribute('aria-hidden') !== 'true',
  );
  if (focusables.length === 0) {
    e.preventDefault();
    panel.focus();
    return;
  }
  const first = focusables[0]!;
  const last = focusables[focusables.length - 1]!;
  const active = document.activeElement as HTMLElement | null;

  if (!active || !panel.contains(active) || active === panel) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
    return;
  }

  if (e.shiftKey && active === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && active === last) {
    e.preventDefault();
    first.focus();
  }
}

export function GalleryPanel({
  captures,
  totalCaptures,
  onTotalChange,
  onRefresh,
  onDelete,
}: GalleryPanelProps) {
  const gridRef = useRef<HTMLDivElement>(null);
  const lightboxPanelRef = useRef<HTMLDivElement>(null);
  const lightboxCloseBtnRef = useRef<HTMLButtonElement>(null);
  const lightboxTriggerRef = useRef<HTMLElement | null>(null);

  const deletePanelRef = useRef<HTMLDivElement>(null);
  const deleteCancelBtnRef = useRef<HTMLButtonElement>(null);
  const deleteTriggerRef = useRef<HTMLElement | null>(null);

  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('all');
  const [offset, setOffset] = useState(0);
  const [refreshTick, setRefreshTick] = useState(0);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [deletedIds, setDeletedIds] = useState<string[]>([]);
  const [compareMode, setCompareMode] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [listLoading, setListLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [lightbox, setLightbox] = useState<CaptureRecord | null>(null);
  const [pendingDelete, setPendingDelete] = useState<CaptureRecord | null>(null);
  const prevLightboxRef = useRef<CaptureRecord | null>(null);
  const prevPendingDeleteRef = useRef<CaptureRecord | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const deletingRef = useRef(false);
  deletingRef.current = deleting;

  const [serverPage, setServerPage] = useState<ServerPageState | null>(null);
  const onTotalChangeRef = useRef(onTotalChange);
  onTotalChangeRef.current = onTotalChange;

  const trimmedSearch = search.trim();
  const capturesSignature = useMemo(() => captures.map((c) => c.id).join('|'), [captures]);
  const activeQueryKey = `${category}::${offset}::${trimmedSearch}`;

  // Clear local optimistic tombstones once parent captures list catches up
  useEffect(() => {
    setDeletedIds((prev) => prev.filter((id) => captures.some((c) => c.id === id)));
  }, [captures]);

  useEffect(() => {
    let cancelled = false;
    const queryKey = activeQueryKey;
    const sig = capturesSignature;
    setListLoading(true);

    api
      .listCaptures({
        limit: PAGE_SIZE,
        offset,
        category: category === 'all' ? undefined : category,
        search: trimmedSearch || undefined,
      })
      .then((res) => {
        if (cancelled) return;
        setError(null);
        setServerPage({
          queryKey,
          capturesSignature: sig,
          captures: res.captures,
          total: res.total,
          offset: res.offset,
          limit: res.limit,
        });
        if (category === 'all' && !trimmedSearch && offset === 0) {
          onTotalChangeRef.current?.(res.total);
        }
        if (res.captures.length === 0 && offset > 0 && res.total > 0) {
          const lastValidOffset = Math.max(0, Math.floor((res.total - 1) / PAGE_SIZE) * PAGE_SIZE);
          if (lastValidOffset !== offset) {
            setOffset(lastValidOffset);
          }
        }
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) return;
        setError(err instanceof Error ? err.message : 'Unable to load captures from local library.');
      })
      .finally(() => {
        if (!cancelled) setListLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeQueryKey, capturesSignature, category, offset, trimmedSearch, refreshTick]);

  const optimisticFiltered = useMemo(() => {
    const q = trimmedSearch.toLowerCase();
    return captures.filter((c) => {
      if (deletedIds.includes(c.id)) return false;
      if (category !== 'all' && c.category !== category) return false;
      if (!q) return true;
      return (
        c.deviceName.toLowerCase().includes(q) ||
        c.url.toLowerCase().includes(q) ||
        c.normalizedUrl.toLowerCase().includes(q) ||
        c.pageTitle.toLowerCase().includes(q)
      );
    });
  }, [captures, category, deletedIds, trimmedSearch]);

  const isServerSynced =
    serverPage !== null &&
    serverPage.queryKey === activeQueryKey &&
    serverPage.capturesSignature === capturesSignature;

  const displayedCaptures = useMemo(() => {
    if (isServerSynced && serverPage) {
      return serverPage.captures.filter((c) => !deletedIds.includes(c.id));
    }
    return optimisticFiltered.slice(offset, offset + PAGE_SIZE);
  }, [deletedIds, isServerSynced, offset, optimisticFiltered, serverPage]);

  const isFiltering = trimmedSearch.length > 0 || category !== 'all';

  const totalItems = useMemo(() => {
    if (isServerSynced && serverPage) {
      const removedHere = serverPage.captures.filter((c) => deletedIds.includes(c.id)).length;
      return Math.max(0, serverPage.total - removedHere);
    }
    if (!isFiltering && typeof totalCaptures === 'number') {
      return Math.max(0, totalCaptures);
    }
    return optimisticFiltered.length;
  }, [deletedIds, isFiltering, isServerSynced, optimisticFiltered.length, serverPage, totalCaptures]);

  const hasAnyCaptures = useMemo(() => {
    if (captures.some((c) => !deletedIds.includes(c.id))) return true;
    if (typeof totalCaptures === 'number' && totalCaptures > 0) return true;
    return false;
  }, [captures, deletedIds, totalCaptures]);

  const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
  const currentPage = Math.min(totalPages, Math.floor(offset / PAGE_SIZE) + 1);
  const rangeStart = totalItems === 0 ? 0 : offset + 1;
  const rangeEnd = totalItems === 0 ? 0 : Math.min(totalItems, offset + displayedCaptures.length);

  useGSAP(
    () => {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const cards = gridRef.current?.querySelectorAll('.gallery-card');
      if (!cards || cards.length === 0) return;
      gsap.fromTo(
        Array.from(cards),
        { opacity: 0, y: 12 },
        { opacity: 1, y: 0, duration: 0.3, stagger: 0.03, ease: 'power2.out', clearProps: 'transform,opacity' },
      );
    },
    { scope: gridRef, dependencies: [category, compareMode, displayedCaptures.length, offset] },
  );

  const closeLightbox = useCallback(() => {
    setLightbox(null);
  }, []);

  const openLightbox = (item: CaptureRecord) => {
    lightboxTriggerRef.current = document.activeElement as HTMLElement | null;
    setLightbox(item);
  };

  useEffect(() => {
    const wasOpen = prevLightboxRef.current !== null;
    prevLightboxRef.current = lightbox;
    if (!lightbox) {
      if (wasOpen && lightboxTriggerRef.current?.isConnected) {
        lightboxTriggerRef.current.focus();
      }
      return;
    }
    lightboxCloseBtnRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeLightbox();
        return;
      }
      trapTabKey(e, lightboxPanelRef.current);
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [lightbox, closeLightbox]);

  const closeDeleteDialog = useCallback(() => {
    if (deletingRef.current) return;
    setPendingDelete(null);
    setDeleteError(null);
  }, []);

  const openDeleteDialog = (item: CaptureRecord) => {
    deleteTriggerRef.current = document.activeElement as HTMLElement | null;
    setDeleteError(null);
    setPendingDelete(item);
  };

  useEffect(() => {
    const wasOpen = prevPendingDeleteRef.current !== null;
    prevPendingDeleteRef.current = pendingDelete;
    if (!pendingDelete) {
      if (wasOpen) {
        if (deleteTriggerRef.current?.isConnected) {
          deleteTriggerRef.current.focus();
        } else {
          document.getElementById('gallery-search-input')?.focus();
        }
      }
      return;
    }
    deleteCancelBtnRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (!deletingRef.current) {
          e.preventDefault();
          closeDeleteDialog();
        }
        return;
      }
      trapTabKey(e, deletePanelRef.current);
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [pendingDelete, closeDeleteDialog]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  const handleClearFilters = () => {
    setSearch('');
    setCategory('all');
    setOffset(0);
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    setError(null);
    try {
      await onRefresh();
      setRefreshTick((t) => t + 1);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      setError(err instanceof Error ? err.message : 'Unable to refresh gallery.');
    } finally {
      setRefreshing(false);
    }
  };

  const handleExportZip = async () => {
    const ids = selectedIds.length > 0 ? selectedIds : displayedCaptures.map((c) => c.id);
    if (ids.length === 0) return;
    setExporting(true);
    setError(null);
    try {
      const blob = await api.exportZip(ids.slice(0, 60));
      triggerBlobDownload(blob, `screnner-captures-${Date.now()}.zip`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      setError(err instanceof Error ? err.message : 'Unable to export ZIP archive.');
    } finally {
      setExporting(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete || deleting) return;
    const targetId = pendingDelete.id;
    deletingRef.current = true;
    setDeleting(true);
    setDeleteError(null);
    setError(null);
    try {
      await onDelete(targetId);
      setDeletedIds((prev) => (prev.includes(targetId) ? prev : [...prev, targetId]));
      setSelectedIds((prev) => prev.filter((id) => id !== targetId));
      setServerPage((prev) =>
        prev
          ? {
              ...prev,
              captures: prev.captures.filter((c) => c.id !== targetId),
              total: Math.max(0, prev.total - 1),
            }
          : null,
      );
      setPendingDelete(null);
      setRefreshTick((t) => t + 1);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setPendingDelete(null);
        return;
      }
      setDeleteError(err instanceof Error ? err.message : 'Unable to delete capture.');
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  };

  const compareItems = useMemo(() => {
    if (selectedIds.length >= 2) {
      return displayedCaptures.filter((c) => selectedIds.includes(c.id)).slice(0, 4);
    }
    return displayedCaptures.slice(0, 3);
  }, [displayedCaptures, selectedIds]);

  return (
    <div ref={gridRef} className="flex-1 flex flex-col min-h-0 min-w-0 max-w-full">
      {/* Toolbar */}
      <div className="px-3 sm:px-5 py-3 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3 min-w-0">
        <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 flex-1 min-w-0 w-full sm:w-auto sm:max-w-md">
          <div className="relative flex-1 min-w-0 w-full sm:w-auto">
            <label htmlFor="gallery-search-input" className="sr-only">
              Filter captures by URL, device, or page title
            </label>
            <Search
              className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              id="gallery-search-input"
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setOffset(0);
              }}
              placeholder="Filter by URL, device, or page title..."
              className="w-full pl-9 pr-3 py-1.5 bg-[var(--bg-base)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
            />
          </div>
          <div className="shrink-0">
            <label htmlFor="gallery-category-select" className="sr-only">
              Filter by media category
            </label>
            <select
              id="gallery-category-select"
              value={category}
              onChange={(e) => {
                setCategory(e.target.value);
                setOffset(0);
              }}
              className="px-2.5 py-1.5 bg-[var(--bg-base)] border border-[var(--border-strong)] text-xs font-mono-tech text-[var(--text-primary)]"
            >
              <option value="all">All Media</option>
              <option value="foldable">Foldables</option>
              <option value="mobile">Smartphones</option>
              <option value="tablet">Tablets</option>
              <option value="laptop">Laptops</option>
              <option value="desktop">Desktops &amp; 4K</option>
              <option value="tv-social">TV &amp; Social</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
          <button
            type="button"
            aria-pressed={compareMode}
            onClick={() => setCompareMode((v) => !v)}
            className={`px-3 py-1.5 text-xs font-medium border flex items-center gap-1.5 cursor-pointer ${
              compareMode
                ? 'bg-[var(--accent)] text-[var(--accent-ink)] border-[var(--accent)] font-semibold'
                : 'bg-[var(--bg-base)] text-[var(--text-secondary)] border-[var(--border-strong)]'
            }`}
          >
            <Columns2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Responsive Compare</span>
          </button>

          <button
            type="button"
            disabled={displayedCaptures.length === 0 || exporting}
            onClick={() => void handleExportZip()}
            className="px-3 py-1.5 text-xs font-semibold bg-[var(--accent)] hover:bg-[var(--accent-hover)] disabled:opacity-40 text-[var(--accent-ink)] flex items-center gap-1.5 cursor-pointer"
          >
            <Archive className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {exporting
                ? 'Packing ZIP...'
                : selectedIds.length > 0
                  ? `Export ZIP (${selectedIds.length})`
                  : `Export All ZIP (${displayedCaptures.length})`}
            </span>
          </button>

          <button
            type="button"
            disabled={refreshing}
            onClick={() => void handleRefresh()}
            className="px-2.5 py-1.5 text-xs border border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-50"
          >
            {refreshing ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="px-4 py-2 bg-[var(--bg-elevated)] border-b border-[var(--status-danger)] text-xs text-[var(--text-primary)] flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 text-[var(--status-danger)] shrink-0" aria-hidden="true" />
            <span className="break-words">{error}</span>
          </div>
          <button
            type="button"
            onClick={() => setError(null)}
            className="font-mono-tech text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto p-3 sm:p-5 min-w-0">
        {displayedCaptures.length === 0 ? (
          <div className="h-full flex items-center justify-center py-8">
            <div className="max-w-sm w-full text-center bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-6 sm:p-8">
              <ImageIcon className="w-8 h-8 text-[var(--text-muted)] mx-auto mb-3" aria-hidden="true" />
              {isFiltering || hasAnyCaptures ? (
                <>
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">No matching captures</h3>
                  <p className="text-xs text-[var(--text-secondary)] mt-1">
                    No saved screenshots matched your current search or media filter.
                  </p>
                  <button
                    type="button"
                    onClick={handleClearFilters}
                    className="mt-4 px-3.5 py-1.5 text-xs font-semibold bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-ink)] cursor-pointer"
                  >
                    Clear Filters
                  </button>
                </>
              ) : (
                <>
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">No Captures Stored Yet</h3>
                  <p className="text-xs text-[var(--text-secondary)] mt-1">
                    Every high-resolution screenshot you capture is checksum-verified (SHA-256) and stored locally
                    here.
                  </p>
                </>
              )}
            </div>
          </div>
        ) : compareMode ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {compareItems.map((item) => (
              <div
                key={item.id}
                className="gallery-card bg-[var(--bg-surface)] border border-[var(--border-strong)] flex flex-col min-w-0"
              >
                <div className="px-3 py-2 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 font-mono-tech text-[11px] min-w-0">
                  <span className="font-semibold text-[var(--accent)] truncate min-w-0">{item.deviceName}</span>
                  <span className="text-[var(--text-secondary)] shrink-0">
                    {item.outputWidth}×{item.outputHeight}
                  </span>
                </div>
                <div className="p-3 bg-[var(--bg-base)] overflow-auto max-h-[65vh] flex justify-center">
                  {item.format === 'pdf' ? (
                    <div className="py-12 text-center text-xs text-[var(--text-secondary)]">
                      <FileText className="w-8 h-8 mx-auto mb-2 text-[var(--accent)]" aria-hidden="true" />
                      PDF Document ({formatBytes(item.fileSize)})
                    </div>
                  ) : (
                    <img
                      src={`/api/captures/${item.id}/file`}
                      alt={`${item.deviceName} capture`}
                      className="max-w-full h-auto border border-[var(--border-subtle)]"
                    />
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {displayedCaptures.map((item) => {
              const isSelected = selectedIds.includes(item.id);
              return (
                <article
                  key={item.id}
                  className={`gallery-card bg-[var(--bg-surface)] border flex flex-col transition-colors min-w-0 ${
                    isSelected
                      ? 'border-[var(--accent)]'
                      : 'border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  <div className="relative h-48 bg-[var(--bg-base)] border-b border-[var(--border-subtle)] overflow-hidden">
                    <button
                      type="button"
                      onClick={() => openLightbox(item)}
                      aria-label={`Open full preview for ${item.deviceName} (${item.pageTitle})`}
                      className="w-full h-full flex items-center justify-center cursor-pointer p-0 bg-transparent border-0"
                    >
                      {item.format === 'pdf' ? (
                        <div className="text-center">
                          <FileText className="w-8 h-8 text-[var(--accent)] mx-auto mb-1" aria-hidden="true" />
                          <span className="font-mono-tech text-[11px] uppercase text-[var(--text-secondary)]">
                            PDF · {formatBytes(item.fileSize)}
                          </span>
                        </div>
                      ) : (
                        <img
                          src={`/api/captures/${item.id}/file`}
                          alt={`${item.deviceName} — ${item.pageTitle}`}
                          loading="lazy"
                          className="w-full h-full object-cover object-top"
                        />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleSelect(item.id)}
                      aria-pressed={isSelected}
                      aria-label={`${isSelected ? 'Deselect' : 'Select'} ${item.deviceName} capture`}
                      className={`absolute top-2 left-2 w-5 h-5 border flex items-center justify-center cursor-pointer ${
                        isSelected
                          ? 'bg-[var(--accent)] border-[var(--accent)] text-[var(--accent-ink)]'
                          : 'bg-[var(--bg-surface)] border-[var(--border-strong)]'
                      }`}
                    >
                      {isSelected && <Check className="w-3.5 h-3.5 stroke-[3]" aria-hidden="true" />}
                    </button>
                    <span className="absolute top-2 right-2 px-1.5 py-0.5 bg-[var(--bg-surface)] border border-[var(--border-strong)] font-mono-tech text-[10px] uppercase text-[var(--text-primary)] pointer-events-none">
                      {item.format} · {item.dpr}x
                    </span>
                  </div>

                  <div className="p-3 flex-1 flex flex-col justify-between gap-2 min-w-0">
                    <div className="min-w-0">
                      <div className="flex items-center justify-between gap-2 min-w-0">
                        <h3 className="text-xs font-semibold text-[var(--text-primary)] truncate min-w-0">
                          {item.deviceName}
                        </h3>
                        <span className="font-mono-tech text-[10px] uppercase text-[var(--accent)] shrink-0">
                          {item.mode}
                        </span>
                      </div>
                      <div
                        className="font-mono-tech text-[11px] text-[var(--text-secondary)] truncate mt-0.5"
                        title={item.normalizedUrl}
                      >
                        {item.normalizedUrl}
                      </div>
                      <div className="font-mono-tech text-[10px] text-[var(--text-muted)] mt-1 flex items-center justify-between">
                        <span>
                          {item.outputWidth}×{item.outputHeight} px
                        </span>
                        <span>{formatBytes(item.fileSize)}</span>
                      </div>
                    </div>

                    <div className="pt-2 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2">
                      <a
                        href={`/api/captures/${item.id}/file?download=1`}
                        className="flex-1 py-1.5 px-2 bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-subtle)] text-[11px] font-medium text-[var(--text-primary)] flex items-center justify-center gap-1.5 no-underline"
                      >
                        <Download className="w-3 h-3" aria-hidden="true" />
                        <span>Download</span>
                      </a>
                      <button
                        type="button"
                        onClick={() => openDeleteDialog(item)}
                        title="Delete capture"
                        aria-label={`Delete ${item.deviceName} capture`}
                        className="p-1.5 border border-[var(--border-subtle)] hover:border-[var(--status-danger)] text-[var(--text-muted)] hover:text-[var(--status-danger)] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Pagination Bar */}
      {totalItems > 0 && (
        <div className="px-3 sm:px-5 py-2.5 bg-[var(--bg-surface)] border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 font-mono-tech text-xs text-[var(--text-secondary)]">
          <div>
            Showing {rangeStart}–{rangeEnd} of {totalItems} · Page {currentPage} of {totalPages}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={offset === 0 || listLoading}
              onClick={() => setOffset((prev) => Math.max(0, prev - PAGE_SIZE))}
              className="px-2.5 py-1 border border-[var(--border-strong)] bg-[var(--bg-base)] text-[var(--text-primary)] disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
            >
              <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Previous</span>
            </button>
            <button
              type="button"
              disabled={offset + PAGE_SIZE >= totalItems || listLoading}
              onClick={() => setOffset((prev) => prev + PAGE_SIZE)}
              className="px-2.5 py-1 border border-[var(--border-strong)] bg-[var(--bg-base)] text-[var(--text-primary)] disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
            >
              <span>Next</span>
              <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {/* Full-Resolution Lightbox Modal */}
      {lightbox && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) closeLightbox();
          }}
          className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="gallery-lightbox-title"
        >
          <div
            ref={lightboxPanelRef}
            tabIndex={-1}
            className="max-w-6xl w-full max-h-[92vh] bg-[var(--bg-surface)] border border-[var(--border-strong)] flex flex-col min-w-0 focus:outline-none"
          >
            <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3 min-w-0">
              <div className="min-w-0 flex-1">
                <div
                  id="gallery-lightbox-title"
                  className="text-sm font-semibold text-[var(--text-primary)] break-words [overflow-wrap:anywhere]"
                >
                  {lightbox.deviceName} · {lightbox.outputWidth}×{lightbox.outputHeight} px (@{lightbox.dpr}x)
                </div>
                <div className="font-mono-tech text-[11px] text-[var(--text-muted)] break-all">
                  SHA-256: {lightbox.sha256}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0 max-w-full min-w-0">
                <a
                  href={`/api/captures/${lightbox.id}/file?download=1`}
                  className="px-3 py-1.5 bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-semibold flex items-center gap-1.5 no-underline"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Download Original</span>
                </a>
                <a
                  href={`/api/captures/${lightbox.id}/file`}
                  target="_blank"
                  rel="noreferrer"
                  className="px-3 py-1.5 border border-[var(--border-strong)] text-xs text-[var(--text-primary)] flex items-center gap-1.5 no-underline"
                >
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Open Raw</span>
                </a>
                <button
                  ref={lightboxCloseBtnRef}
                  type="button"
                  onClick={closeLightbox}
                  aria-label="Close lightbox"
                  className="px-3 py-1.5 border border-[var(--border-strong)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Close</span>
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto p-4 canvas-drafting-grid flex items-start justify-center">
              {lightbox.format === 'pdf' ? (
                <div className="my-auto p-8 bg-[var(--bg-surface)] border border-[var(--border-strong)] text-center">
                  <FileText className="w-10 h-10 text-[var(--accent)] mx-auto mb-2" aria-hidden="true" />
                  <p className="text-xs text-[var(--text-secondary)]">
                    PDF ready for download ({formatBytes(lightbox.fileSize)}).
                  </p>
                </div>
              ) : (
                <img
                  src={`/api/captures/${lightbox.id}/file`}
                  alt={lightbox.deviceName}
                  className="max-w-full h-auto border border-[var(--border-strong)]"
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Dialog */}
      {pendingDelete && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget && !deleting) closeDeleteDialog();
          }}
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="delete-capture-dialog-title"
        >
          <div
            ref={deletePanelRef}
            tabIndex={-1}
            className="w-full max-w-md min-w-0 bg-[var(--bg-surface)] border border-[var(--border-strong)] p-5 space-y-4 focus:outline-none"
          >
            <div className="flex items-start justify-between gap-3 min-w-0">
              <div className="min-w-0 flex-1">
                <h2 id="delete-capture-dialog-title" className="text-sm font-semibold text-[var(--text-primary)]">
                  Delete Saved Capture?
                </h2>
                <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed break-words [overflow-wrap:anywhere]">
                  Permanently remove the{' '}
                  <strong className="text-[var(--text-primary)] break-words [overflow-wrap:anywhere]">
                    {pendingDelete.deviceName}
                  </strong>{' '}
                  screenshot for <span className="font-mono-tech break-all">{pendingDelete.normalizedUrl}</span>?
                </p>
              </div>
              <button
                type="button"
                disabled={deleting}
                onClick={closeDeleteDialog}
                aria-label="Dismiss dialog"
                className="p-1 shrink-0 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-50"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            {deleteError && (
              <div
                role="alert"
                className="p-2.5 bg-[var(--bg-base)] border border-[var(--status-danger)] text-xs text-[var(--text-primary)] break-words"
              >
                {deleteError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                ref={deleteCancelBtnRef}
                type="button"
                disabled={deleting}
                onClick={closeDeleteDialog}
                className="px-3.5 py-1.5 text-xs border border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="px-3.5 py-1.5 text-xs font-semibold bg-[var(--status-danger)] text-[var(--accent-ink)] cursor-pointer disabled:opacity-50"
              >
                {deleting ? 'Deleting...' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
