import { useEffect, useState } from 'react';
import { API_LATEST } from '../data';

export interface ReleaseAsset {
  name: string;
  url: string;
  sizeMb: number;
}

export interface ReleaseState {
  status: 'loading' | 'ready' | 'fallback';
  tag: string | null;
  setup: ReleaseAsset | null;
  portable: ReleaseAsset | null;
  checksums: string | null;
}

interface GithubAsset {
  name: string;
  browser_download_url: string;
  size: number;
}

interface GithubRelease {
  tag_name: string;
  assets: GithubAsset[];
}

function isGithubRelease(value: unknown): value is GithubRelease {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.tag_name === 'string' && Array.isArray(v.assets);
}

function toAsset(a: GithubAsset | undefined): ReleaseAsset | null {
  if (!a) return null;
  return { name: a.name, url: a.browser_download_url, sizeMb: Math.round((a.size / (1024 * 1024)) * 10) / 10 };
}

/** Reads the latest GitHub release so download buttons always point at the newest .exe files. */
export function useLatestRelease(): ReleaseState {
  const [state, setState] = useState<ReleaseState>({
    status: 'loading',
    tag: null,
    setup: null,
    portable: null,
    checksums: null,
  });

  useEffect(() => {
    const controller = new AbortController();
    fetch(API_LATEST, { signal: controller.signal, headers: { Accept: 'application/vnd.github+json' } })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .then((data: unknown) => {
        if (!isGithubRelease(data)) throw new Error('Unexpected release payload');
        const setup = data.assets.find((a) => /^SCRENNER-Setup-.+\.exe$/.test(a.name));
        const portable = data.assets.find((a) => /^SCRENNER-Portable-.+\.exe$/.test(a.name));
        const sums = data.assets.find((a) => a.name === 'SHA256SUMS.txt');
        setState({
          status: setup || portable ? 'ready' : 'fallback',
          tag: data.tag_name,
          setup: toAsset(setup),
          portable: toAsset(portable),
          checksums: sums?.browser_download_url ?? null,
        });
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setState({ status: 'fallback', tag: null, setup: null, portable: null, checksums: null });
      });
    return () => controller.abort();
  }, []);

  return state;
}
