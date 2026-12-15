import { Download, Github } from 'lucide-react';
import { REPO_URL } from '../data';
import { Mark } from './Mark';

const LINKS = [
  { href: '#devices', label: 'Screens' },
  { href: '#how', label: 'How it works' },
  { href: '#features', label: 'Features' },
  { href: '#security', label: 'Security' },
  { href: '#faq', label: 'FAQ' },
] as const;

export function Header() {
  return (
    <header className="sticky top-0 z-40 border-b border-line bg-ink">
      <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-4 px-5 sm:px-8">
        <a href="#top" aria-label="SCRENNER, back to top" className="flex items-center gap-3">
          <Mark className="h-8 w-8" />
          <span className="text-[0.95rem] font-extrabold tracking-[0.2em]">SCRENNER</span>
        </a>

        <nav aria-label="Primary" className="hidden items-center gap-8 text-sm text-mute lg:flex">
          {LINKS.map((l) => (
            <a key={l.href} href={l.href} className="transition-colors hover:text-paper">
              {l.label}
            </a>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          <a
            href={REPO_URL}
            target="_blank"
            rel="noreferrer"
            aria-label="SCRENNER on GitHub"
            className="btn btn-ghost hidden px-3 sm:inline-flex"
          >
            <Github className="h-4 w-4" aria-hidden="true" />
            <span className="hidden md:inline">GitHub</span>
          </a>
          <a href="#download" className="btn btn-signal">
            <Download className="h-4 w-4" aria-hidden="true" />
            Download
          </a>
        </div>
      </div>
    </header>
  );
}
