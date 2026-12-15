import { useRef } from 'react';
import { Download, FileCheck2, ShieldQuestion } from 'lucide-react';
import { LATEST_URL, REPO_URL, RELEASES_URL } from '../data';
import { type ReleaseAsset, useLatestRelease } from '../lib/useLatestRelease';
import { useReveal } from '../lib/useReveal';

interface PackageCardProps {
  title: string;
  blurb: string;
  asset: ReleaseAsset | null;
  loading: boolean;
  primary?: boolean;
}

function PackageCard({ title, blurb, asset, loading, primary = false }: PackageCardProps) {
  const href = asset?.url ?? LATEST_URL;
  const label = loading ? 'Checking latest release' : asset ? `Download ${asset.sizeMb} MB` : 'Open releases page';
  return (
    <div data-reveal className="flex flex-col justify-between gap-8 border-2 border-ink bg-signal p-6 sm:p-7">
      <div>
        <p className="eyebrow !text-ink">{primary ? 'Recommended' : 'No install'}</p>
        <h3 className="mt-3 text-2xl font-extrabold tracking-tight">{title}</h3>
        <p className="mt-2 font-medium">{blurb}</p>
        {asset && <p className="mt-3 break-all font-mono text-xs">{asset.name}</p>}
      </div>
      <a
        href={href}
        aria-disabled={loading}
        className={primary ? 'btn btn-ink' : 'btn border-ink text-ink hover:bg-ink hover:text-paper'}
      >
        <Download className="h-4 w-4" aria-hidden="true" />
        {label}
      </a>
    </div>
  );
}

export function DownloadSection() {
  const root = useRef<HTMLElement>(null);
  const release = useLatestRelease();
  useReveal(root);
  const loading = release.status === 'loading';

  return (
    <section id="download" ref={root} className="bg-signal text-ink">
      <div className="mx-auto max-w-[1440px] px-5 py-20 sm:px-8 lg:py-28">
        <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr] lg:items-end">
          <h2 data-reveal className="display text-[clamp(3rem,10vw,9.5rem)]">
            Install in
            <br />
            one click.
          </h2>
          <p data-reveal className="max-w-md text-lg font-medium">
            Free for Windows 10 and 11. No Node.js, no terminal, no account.
            {release.tag && <span className="mt-3 block font-mono text-sm">Latest release: {release.tag}</span>}
          </p>
        </div>

        <div className="mt-14 grid gap-4 md:grid-cols-2">
          <PackageCard
            primary
            title="Installer"
            blurb="Per-user setup with Desktop and Start Menu shortcuts. No administrator rights needed."
            asset={release.setup}
            loading={loading}
          />
          <PackageCard
            title="Portable"
            blurb="A single file you can run from a USB drive. Nothing is installed."
            asset={release.portable}
            loading={loading}
          />
        </div>

        <div className="mt-12 grid gap-px border-2 border-ink bg-ink md:grid-cols-2">
          <div data-reveal className="bg-signal p-6 sm:p-7">
            <p className="flex items-center gap-2 text-lg font-extrabold">
              <ShieldQuestion className="h-5 w-5" aria-hidden="true" />
              Seeing a Windows SmartScreen screen?
            </p>
            <ol className="mt-4 list-decimal space-y-1.5 pl-5 font-medium">
              <li>Click &quot;More info&quot; (Informations complementaires).</li>
              <li>Check the file name matches the download.</li>
              <li>Click &quot;Run anyway&quot; (Executer quand meme).</li>
            </ol>
            <p className="mt-4 text-sm">
              This appears for every open-source app without a paid publisher certificate. The source is public and
              auditable.
            </p>
          </div>
          <div data-reveal className="bg-signal p-6 sm:p-7">
            <p className="flex items-center gap-2 text-lg font-extrabold">
              <FileCheck2 className="h-5 w-5" aria-hidden="true" />
              Verify your download
            </p>
            <p className="mt-4 font-medium">
              Every release ships SHA256SUMS.txt. Compare it with this PowerShell command:
            </p>
            <code className="mt-3 block overflow-x-auto bg-ink p-3 font-mono text-xs text-paper">
              Get-FileHash .\SCRENNER-Setup-*.exe -Algorithm SHA256
            </code>
            <p className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-sm font-bold">
              <a className="underline underline-offset-4" href={RELEASES_URL} target="_blank" rel="noreferrer">
                All releases
              </a>
              <a className="underline underline-offset-4" href={REPO_URL} target="_blank" rel="noreferrer">
                Source code
              </a>
              {release.checksums && (
                <a className="underline underline-offset-4" href={release.checksums} target="_blank" rel="noreferrer">
                  SHA256SUMS.txt
                </a>
              )}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
