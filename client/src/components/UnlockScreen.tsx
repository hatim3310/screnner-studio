import { useRef, useState } from 'react';
import gsap from 'gsap';
import { useGSAP } from '@gsap/react';
import { AlertCircle, ArrowRight, KeyRound, Loader2, ShieldAlert, ShieldCheck } from 'lucide-react';
import { api } from '../lib/api';

gsap.registerPlugin(useGSAP);

interface UnlockScreenProps {
  onUnlocked: (csrfToken: string) => void;
  reason?: string | null;
}

export function UnlockScreen({ onUnlocked, reason = null }: UnlockScreenProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [token, setToken] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useGSAP(
    () => {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const targets = containerRef.current?.querySelectorAll('.unlock-reveal');
      if (!targets || targets.length === 0) return;
      gsap.from(Array.from(targets), {
        y: 16,
        opacity: 0,
        duration: 0.45,
        stagger: 0.06,
        ease: 'power3.out',
        clearProps: 'transform,opacity',
      });
    },
    { scope: containerRef },
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token.trim()) {
      setError('Enter the SCRENNER access token to unlock your local studio.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await api.unlock(token.trim());
      if (res.authenticated && res.csrfToken) {
        api.setCsrfToken(res.csrfToken);
        onUnlocked(res.csrfToken);
      } else {
        setError('Unable to verify that access token. Please check it and try again.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to unlock session.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      ref={containerRef}
      className="min-h-screen w-full canvas-drafting-grid flex items-center justify-center p-4"
    >
      <div className="w-full max-w-lg bg-[var(--bg-surface)] border border-[var(--border-subtle)] p-6 sm:p-8">
        <div className="unlock-reveal flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-5 mb-6">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 border border-[var(--accent)] bg-[var(--bg-base)] flex items-center justify-center shrink-0">
              <svg viewBox="0 0 24 24" className="w-6 h-6" fill="none" aria-hidden="true">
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
              <div className="text-xs font-mono-tech uppercase tracking-[0.18em] text-[var(--text-muted)]">
                SCRENNER
              </div>
              <h1 className="text-lg font-semibold tracking-tight text-[var(--text-primary)]">
                Private Studio Access
              </h1>
            </div>
          </div>
          <span className="font-mono-tech text-[11px] px-2 py-1 border border-[var(--border-strong)] text-[var(--text-secondary)]">
            127.0.0.1 ONLY
          </span>
        </div>

        <p className="unlock-reveal text-sm text-[var(--text-secondary)] leading-relaxed mb-5">
          SCRENNER runs privately on this computer and never sends your screenshots or URLs to external servers.
          Desktop launches sign in automatically; if your workspace is locked, paste the access token from your
          startup window below.
        </p>

        {reason && !error && (
          <div
            role="status"
            className="unlock-reveal flex items-start gap-2 p-3 mb-5 bg-[var(--bg-elevated)] border border-[var(--status-warn)] text-xs text-[var(--text-primary)]"
          >
            <ShieldAlert className="w-4 h-4 text-[var(--status-warn)] shrink-0 mt-0.5" aria-hidden="true" />
            <span>{reason}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="unlock-reveal space-y-4">
          <div>
            <label
              htmlFor="session-token-input"
              className="block text-xs font-mono-tech uppercase tracking-wider text-[var(--text-secondary)] mb-2"
            >
              Local Session Token
            </label>
            <div className="relative">
              <KeyRound
                className="w-4 h-4 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                id="session-token-input"
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={token}
                onChange={(e) => setToken(e.target.value)}
                aria-describedby={error ? 'session-token-error' : undefined}
                placeholder="Paste your SCRENNER access token"
                className="w-full pl-10 pr-3 py-2.5 bg-[var(--bg-base)] border border-[var(--border-strong)] text-sm font-mono-tech text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)]"
              />
            </div>
          </div>

          {error && (
            <div
              id="session-token-error"
              role="alert"
              className="flex items-start gap-2 p-3 bg-[var(--bg-elevated)] border border-[var(--status-danger)] text-xs text-[var(--text-primary)]"
            >
              <AlertCircle className="w-4 h-4 text-[var(--status-danger)] shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            aria-busy={submitting}
            className="w-full py-2.5 px-4 bg-[var(--accent)] hover:bg-[var(--accent-hover)] disabled:opacity-50 text-[var(--accent-ink)] font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            {submitting && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
            <span>{submitting ? 'Checking Access Token...' : 'Unlock Studio'}</span>
            {!submitting && <ArrowRight className="w-4 h-4" aria-hidden="true" />}
          </button>
        </form>

        <div className="unlock-reveal mt-6 pt-5 border-t border-[var(--border-subtle)] grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11px] font-mono-tech text-[var(--text-muted)]">
          <div className="flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-[var(--status-safe)] shrink-0" aria-hidden="true" />
            <span>Private Browser Session</span>
          </div>
          <div className="flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-[var(--status-safe)] shrink-0" aria-hidden="true" />
            <span>Local-Only Network Protection</span>
          </div>
        </div>
      </div>
    </div>
  );
}
