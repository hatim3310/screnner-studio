export const REPO = 'hatim3310/screnner-studio';
export const REPO_URL = `https://github.com/${REPO}`;
export const RELEASES_URL = `${REPO_URL}/releases`;
export const LATEST_URL = `${REPO_URL}/releases/latest`;
export const API_LATEST = `https://api.github.com/repos/${REPO}/releases/latest`;

export interface DemoDevice {
  id: string;
  name: string;
  group: string;
  w: number;
  h: number;
  dpr: number;
  fold?: 'vertical' | 'horizontal';
}

/** Subset of shared/devices.ts used by the interactive viewport lab. */
export const DEVICES: readonly DemoDevice[] = [
  { id: 'iphone-fold-unfolded', name: 'iPhone Fold (Unfolded)', group: 'Foldable', w: 780, h: 844, dpr: 3, fold: 'vertical' },
  { id: 'iphone-fold-cover', name: 'iPhone Fold (Cover)', group: 'Foldable', w: 390, h: 844, dpr: 3 },
  { id: 'galaxy-z-fold-6', name: 'Galaxy Z Fold 6 (Unfolded)', group: 'Foldable', w: 717, h: 840, dpr: 3, fold: 'vertical' },
  { id: 'galaxy-z-flip-6', name: 'Galaxy Z Flip 6', group: 'Foldable', w: 412, h: 915, dpr: 3, fold: 'horizontal' },
  { id: 'mobile-small-320', name: 'Small mobile 320', group: 'Phone', w: 320, h: 568, dpr: 2 },
  { id: 'iphone-16-pro-max', name: 'iPhone 16 Pro Max', group: 'Phone', w: 440, h: 956, dpr: 3 },
  { id: 'ipad-mini', name: 'iPad Mini', group: 'Tablet', w: 744, h: 1133, dpr: 2 },
  { id: 'ipad-pro-13', name: 'iPad Pro 13"', group: 'Tablet', w: 1024, h: 1366, dpr: 2 },
  { id: 'macbook-air-13', name: 'MacBook Air 13"', group: 'Laptop', w: 1280, h: 800, dpr: 2 },
  { id: 'desktop-fhd', name: 'Desktop Full HD', group: 'Desktop', w: 1920, h: 1080, dpr: 2 },
  { id: 'ultrawide-21-9', name: 'Ultra-wide 21:9', group: 'Desktop', w: 3440, h: 1440, dpr: 1 },
  { id: 'desktop-4k-uhd', name: 'Desktop 4K UHD', group: 'Desktop', w: 3840, h: 2160, dpr: 1 },
  { id: 'open-graph-card', name: 'Open Graph card', group: 'Social', w: 1200, h: 630, dpr: 2 },
  { id: 'social-story', name: 'Story 9:16', group: 'Social', w: 540, h: 960, dpr: 2 },
];

export const TICKER_ITEMS: readonly string[] = [
  'iPhone Fold 780x844',
  'Galaxy Z Fold 6',
  'iPad Pro 13"',
  'MacBook Pro 16"',
  'Desktop 4K UHD',
  'Ultra-wide 21:9',
  'Open Graph 1200x630',
  'Story 9:16',
  'Surface Pro 11',
  'Pixel 9 Pro Fold',
  'Galaxy S25 Ultra',
  'Small mobile 320',
];

export const FEATURES: readonly { n: string; title: string; text: string; spec: string }[] = [
  {
    n: '01',
    title: '27 screens, plus your own',
    text: 'Foldables, phones, tablets, laptops, desktops up to 4K, TV and social formats. Four one-click packs, and unlimited custom screens saved locally.',
    spec: '6 categories / 4 packs',
  },
  {
    n: '02',
    title: 'Sharp up to 4x DPI',
    text: 'Pick 1x to 4x pixel density, portrait or landscape, light or dark, and export lossless PNG, WebP, JPEG or vector PDF.',
    spec: 'png / webp / jpeg / pdf',
  },
  {
    n: '03',
    title: 'Capture just the part you want',
    text: 'Region Picker loads the live page. Snap onto any section with DOM Snap, or drag a pixel-exact box with Free Crop.',
    spec: 'DOM Snap / Free Crop',
  },
  {
    n: '04',
    title: 'Screen a whole site in one run',
    text: 'The Full Site Crawler discovers same-origin pages, then captures each one on every screen you selected, with live progress and cancel.',
    spec: 'up to 15 pages',
  },
  {
    n: '05',
    title: 'Compare, then ship a clean ZIP',
    text: 'Search your history, compare screens side by side, and export a ZIP with a manifest.json and a SHA-256 for every file.',
    spec: 'manifest.json + SHA-256',
  },
  {
    n: '06',
    title: 'Local-first, no account',
    text: 'Your URLs, screenshots and presets stay on your PC. Nothing is uploaded, nothing phones home.',
    spec: '%LOCALAPPDATA%\\SCRENNER',
  },
];

export const SECURITY_LAYERS: readonly { title: string; text: string }[] = [
  {
    title: 'Loopback only',
    text: 'The engine binds to 127.0.0.1. Host, Origin and Sec-Fetch-Site headers are checked to defeat DNS rebinding.',
  },
  {
    title: 'Session and CSRF',
    text: 'HttpOnly, SameSite=Strict cookies and a constant-time CSRF token on every state change.',
  },
  {
    title: 'DNS-pinned SSRF firewall',
    text: 'Blocks private networks, cloud metadata addresses, unsafe schemes, credentials in URLs and redirect tricks, including inside the browser.',
  },
  {
    title: 'Hardened desktop shell',
    text: 'Electron runs with context isolation and sandbox on, node integration off, and strict navigation and permission denial.',
  },
  {
    title: 'Verifiable files',
    text: 'UUID-only file names stop path traversal. Every capture carries a SHA-256, and releases ship checksums.',
  },
];

export const FAQ: readonly { q: string; a: string }[] = [
  {
    q: 'Why does Windows show a SmartScreen warning?',
    a: 'SCRENNER is an unsigned open-source app, so Windows does not recognise the publisher yet. Click "More info" (Informations complementaires), confirm the file name, then click "Run anyway" (Executer quand meme). You can verify the download with SHA256SUMS.txt from the release first.',
  },
  {
    q: 'Does SCRENNER upload my links or screenshots?',
    a: 'No. Everything runs on your machine. The capture engine listens on 127.0.0.1 only, and files are stored in %LOCALAPPDATA%\\SCRENNER.',
  },
  {
    q: 'Can I capture my local dev server?',
    a: 'Yes. Turn on Localhost Mode, then enter http://localhost:3000 or similar. It is off by default. Private LAN addresses and cloud metadata addresses stay blocked.',
  },
  {
    q: 'How accurate is the iPhone Fold preset?',
    a: 'The iPhone Fold presets (780x844 unfolded, 390x844 cover) are reference sizes for the foldable form factor, with an optional crease guide. You can edit them or add exact sizes as custom screens.',
  },
  {
    q: 'Which Windows versions are supported?',
    a: 'Windows 10 and 11, 64-bit. The installer needs no administrator rights and bundles a Chromium runtime, with Edge or Chrome as a fallback.',
  },
  {
    q: 'Is it really free and open source?',
    a: 'Yes, MIT licensed. Read the code, fork it, and send improvements on GitHub.',
  },
];
