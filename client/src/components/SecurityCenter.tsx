import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import type { SecurityEventRecord, SecurityPosture } from '@shared/schemas';
import { api, ApiError, formatBytes } from '../lib/api';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

interface SecurityCenterProps {
  onRotated: (newCsrfToken: string) => void;
  onPurged: () => Promise<void>;
  onLogout: () => Promise<void>;
}

export function SecurityCenter({ onRotated, onPurged, onLogout }: SecurityCenterProps) {
  const mountedRef = useRef(true);
  const purgePanelRef = useRef<HTMLDivElement>(null);
  const purgeCancelBtnRef = useRef<HTMLButtonElement>(null);
  const purgeTriggerRef = useRef<HTMLButtonElement>(null);

  const [posture, setPosture] = useState<SecurityPosture | null>(null);
  const [events, setEvents] = useState<SecurityEventRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [newTokenBanner, setNewTokenBanner] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [showPurgeDialog, setShowPurgeDialog] = useState(false);
  const prevShowPurgeRef = useRef(false);
  const [purging, setPurging] = useState(false);
  const [purgeError, setPurgeError] = useState<string | null>(null);
  const purgingRef = useRef(false);
  purgingRef.current = purging;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadPosture = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.getSecurityPosture();
      if (!mountedRef.current) return;
      setPosture(data.posture);
      setEvents(data.events);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'Unable to load security posture and audit log.');
      }
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadPosture();
  }, [loadPosture]);

  const closePurgeDialog = useCallback(() => {
    if (purgingRef.current) return;
    setShowPurgeDialog(false);
    setPurgeError(null);
  }, []);

  useEffect(() => {
    const wasOpen = prevShowPurgeRef.current;
    prevShowPurgeRef.current = showPurgeDialog;
    if (!showPurgeDialog) {
      if (wasOpen && purgeTriggerRef.current?.isConnected) {
        purgeTriggerRef.current.focus();
      }
      return;
    }
    purgeCancelBtnRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (!purgingRef.current) {
          e.preventDefault();
          closePurgeDialog();
        }
        return;
      }
      if (e.key !== 'Tab') return;
      const panel = purgePanelRef.current;
      if (!panel) return;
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
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [showPurgeDialog, closePurgeDialog]);

  const handleRotate = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.rotateSecret();
      api.setCsrfToken(res.csrfToken);
      onRotated(res.csrfToken);
      if (mountedRef.current) {
        setNewTokenBanner(res.newUnlockToken);
      }
      await loadPosture();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'Unable to rotate session secret.');
      }
    } finally {
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  };

  const handleLogoutClick = async () => {
    setBusy(true);
    setError(null);
    try {
      await onLogout();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return;
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'Unable to lock session.');
      }
    } finally {
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  };

  const handleConfirmPurge = async () => {
    if (purging) return;
    purgingRef.current = true;
    setPurging(true);
    setBusy(true);
    setPurgeError(null);
    setError(null);
    try {
      await api.purgeAllCaptures();
      await onPurged();
      await loadPosture();
      if (mountedRef.current) {
        setShowPurgeDialog(false);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        if (mountedRef.current) setShowPurgeDialog(false);
        return;
      }
      if (mountedRef.current) {
        setPurgeError(err instanceof Error ? err.message : 'Unable to purge local captures.');
      }
    } finally {
      purgingRef.current = false;
      if (mountedRef.current) {
        setPurging(false);
        setBusy(false);
      }
    }
  };

  return (
    <div className="flex-1 p-4 sm:p-6 overflow-y-auto min-w-0 max-w-full">
      <div className="max-w-5xl mx-auto space-y-6 min-w-0">
        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-4 sm:p-6 min-w-0">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--border-subtle)] pb-4 mb-5">
            <div className="min-w-0">
              <div className="text-[11px] font-mono-tech uppercase tracking-wider text-[var(--text-muted)]">
                Zero-Trust Defense Architecture
              </div>
              <h2 className="text-lg font-semibold text-[var(--text-primary)] mt-0.5">
                Local Security Posture &amp; Audit Log
              </h2>
              <p className="text-xs text-[var(--text-secondary)] mt-1">
                Every capture runs inside an isolated ephemeral browser context with private-network SSRF blocking,
                strict origin checks, and local-only session authentication.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadPosture()}
              disabled={loading || busy}
              className="px-3 py-1.5 text-xs border border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>Refresh Audit</span>
            </button>
          </div>

          {error && (
            <div
              role="alert"
              className="mb-5 p-3 bg-[var(--bg-base)] border border-[var(--status-danger)] text-xs text-[var(--text-primary)] flex flex-wrap items-center justify-between gap-2"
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

          {posture && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 mb-5">
              {[
                {
                  title: 'Loopback Isolation',
                  detail: `${posture.boundHost}:${posture.port} (LAN blocked)`,
                },
                {
                  title: 'SSRF & Metadata Firewall',
                  detail: 'Blocks RFC1918, IMDS, IPv6 transition & redirects',
                },
                {
                  title: 'DNS Rebinding & Origin Guard',
                  detail: 'Strict Host + Sec-Fetch-Site + Origin verification',
                },
                {
                  title: 'Cryptographic Session + CSRF',
                  detail: 'HttpOnly SameSite=Strict + timingSafeEqual CSRF',
                },
                {
                  title: 'Ephemeral Browser Sandbox',
                  detail: 'Zero persistent cookies, WebRTC off, no downloads',
                },
                {
                  title: 'Blocked Threats / Local Storage',
                  detail: `${posture.totalBlockedAttempts} blocked · ${posture.totalCaptures} files (${formatBytes(posture.storageBytes)})`,
                },
              ].map((item) => (
                <div
                  key={item.title}
                  className="p-3.5 bg-[var(--bg-base)] border border-[var(--border-subtle)] flex items-start gap-2.5 min-w-0"
                >
                  <CheckCircle2 className="w-4 h-4 text-[var(--status-safe)] shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[var(--text-primary)]">{item.title}</div>
                    <div className="font-mono-tech text-[11px] text-[var(--text-secondary)] mt-0.5 break-words">
                      {item.detail}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {newTokenBanner && (
            <div role="status" className="mb-5 p-4 bg-[var(--bg-base)] border border-[var(--accent)]">
              <div className="text-xs font-semibold text-[var(--accent)] mb-1">
                New Session Unlock Token Generated
              </div>
              <p className="text-[11px] text-[var(--text-secondary)] mb-2">
                Copy and store this unlock token if you need to re-unlock this workspace later.
              </p>
              <div className="font-mono-tech text-xs text-[var(--text-primary)] break-all select-all">
                {newTokenBanner}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRotate()}
              className="px-3.5 py-2 text-xs font-semibold bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[var(--text-primary)] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <KeyRound className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
              <span>Rotate Session Secret</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleLogoutClick()}
              className="px-3.5 py-2 text-xs font-semibold bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)] border border-[var(--border-strong)] text-[var(--text-primary)] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Lock className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Lock Session Now</span>
            </button>
            <button
              ref={purgeTriggerRef}
              type="button"
              disabled={busy}
              onClick={() => {
                setPurgeError(null);
                setShowPurgeDialog(true);
              }}
              className="px-3.5 py-2 text-xs font-semibold bg-[var(--bg-base)] hover:border-[var(--status-danger)] border border-[var(--border-strong)] text-[var(--status-danger)] flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Purge All Local Captures</span>
            </button>
          </div>
        </div>

        {/* Audit Event Log */}
        <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] min-w-0">
          <div className="px-4 sm:px-5 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2">
            <div className="text-xs font-mono-tech uppercase text-[var(--text-secondary)]">
              SQLite Security Audit Trail ({events.length} recent events)
            </div>
            <ShieldCheck className="w-4 h-4 text-[var(--status-safe)] shrink-0" aria-hidden="true" />
          </div>

          <div className="overflow-x-auto max-w-full">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-base)] font-mono-tech text-[10px] uppercase text-[var(--text-muted)]">
                  <th className="py-2.5 px-4">Severity</th>
                  <th className="py-2.5 px-4">Event</th>
                  <th className="py-2.5 px-4">Detail</th>
                  <th className="py-2.5 px-4">Timestamp (UTC)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {events.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-8 px-4 text-center text-xs text-[var(--text-muted)]">
                      {loading
                        ? 'Loading security audit events...'
                        : 'No security events recorded yet. Blocked requests, session locks, and purges appear here.'}
                    </td>
                  </tr>
                ) : (
                  events.map((ev) => (
                    <tr key={ev.id} className="hover:bg-[var(--bg-elevated)]">
                      <td className="py-2.5 px-4 font-mono-tech whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] uppercase border ${
                            ev.severity === 'blocked' || ev.severity === 'critical'
                              ? 'border-[var(--status-danger)] text-[var(--status-danger)]'
                              : ev.severity === 'warn'
                                ? 'border-[var(--status-warn)] text-[var(--status-warn)]'
                                : 'border-[var(--border-strong)] text-[var(--text-secondary)]'
                          }`}
                        >
                          {(ev.severity === 'blocked' || ev.severity === 'critical') && (
                            <ShieldAlert className="w-3 h-3" aria-hidden="true" />
                          )}
                          {ev.severity}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 font-mono-tech text-[11px] text-[var(--text-primary)] whitespace-nowrap">
                        {ev.eventType}
                      </td>
                      <td className="py-2.5 px-4 text-[var(--text-secondary)]">
                        <div>{ev.detail}</div>
                        {ev.targetUrl && (
                          <div className="font-mono-tech text-[10px] text-[var(--text-muted)] truncate max-w-md">
                            {ev.targetUrl}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-4 font-mono-tech text-[10px] text-[var(--text-muted)] whitespace-nowrap">
                        {ev.createdAt.replace('T', ' ').slice(0, 19)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Purge Confirmation Dialog */}
      {showPurgeDialog && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget && !purging) closePurgeDialog();
          }}
          className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="purge-confirm-title"
        >
          <div
            ref={purgePanelRef}
            tabIndex={-1}
            className="w-full max-w-md min-w-0 bg-[var(--bg-surface)] border border-[var(--border-strong)] p-5 space-y-4 focus:outline-none"
          >
            <div className="flex items-start justify-between gap-3 min-w-0">
              <div className="min-w-0 flex-1">
                <h2 id="purge-confirm-title" className="text-sm font-semibold text-[var(--text-primary)]">
                  Purge All Local Captures?
                </h2>
                <p className="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed break-words [overflow-wrap:anywhere]">
                  This permanently deletes every saved screenshot and capture record from local storage. This action
                  cannot be undone.
                </p>
              </div>
              <button
                type="button"
                disabled={purging}
                onClick={closePurgeDialog}
                aria-label="Dismiss dialog"
                className="p-1 shrink-0 text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-50"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            {purgeError && (
              <div
                role="alert"
                className="p-2.5 bg-[var(--bg-base)] border border-[var(--status-danger)] text-xs text-[var(--text-primary)] break-words"
              >
                {purgeError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                ref={purgeCancelBtnRef}
                type="button"
                disabled={purging}
                onClick={closePurgeDialog}
                className="px-3.5 py-1.5 text-xs border border-[var(--border-strong)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={purging}
                onClick={() => void handleConfirmPurge()}
                className="px-3.5 py-1.5 text-xs font-semibold bg-[var(--status-danger)] text-[var(--accent-ink)] cursor-pointer disabled:opacity-50"
              >
                {purging ? 'Purging...' : 'Confirm Purge'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
