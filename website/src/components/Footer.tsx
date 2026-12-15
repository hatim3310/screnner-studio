import { REPO_URL, RELEASES_URL } from '../data';
import { Mark } from './Mark';

export function Footer() {
  return (
    <footer className="bg-ink">
      <div className="mx-auto max-w-[1440px] px-5 py-14 sm:px-8">
        <div className="flex flex-col gap-10 md:flex-row md:items-end md:justify-between">
          <div>
            <div className="flex items-center gap-3">
              <Mark className="h-10 w-10" />
              <span className="text-lg font-extrabold tracking-[0.2em]">SCRENNER</span>
            </div>
            <p className="mt-4 max-w-sm text-mute">
              Open-source responsive screenshot studio for Windows. Capture every screen, keep every file.
            </p>
          </div>
          <nav aria-label="Footer" className="flex flex-wrap gap-x-8 gap-y-3 text-sm text-mute">
            <a className="hover:text-paper" href={REPO_URL} target="_blank" rel="noreferrer">
              GitHub
            </a>
            <a className="hover:text-paper" href={RELEASES_URL} target="_blank" rel="noreferrer">
              Releases
            </a>
            <a className="hover:text-paper" href={`${REPO_URL}/blob/main/SECURITY.md`} target="_blank" rel="noreferrer">
              Security
            </a>
            <a className="hover:text-paper" href={`${REPO_URL}/blob/main/CONTRIBUTING.md`} target="_blank" rel="noreferrer">
              Contribute
            </a>
            <a className="hover:text-paper" href={`${REPO_URL}/blob/main/LICENSE`} target="_blank" rel="noreferrer">
              MIT License
            </a>
          </nav>
        </div>
        <p className="mt-12 border-t border-line pt-6 font-mono text-xs text-mute">
          2026 SCRENNER Contributors. Released under the MIT License.
        </p>
      </div>
    </footer>
  );
}
