import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const outDir = process.argv[2];
const server = spawn(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview'], {
  cwd: root,
  stdio: 'ignore',
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
await wait(2500);

const browser = await chromium.launch();
const results = [];
try {
  for (const [name, width, height] of [['mobile', 375, 812], ['tablet', 820, 1180], ['desktop', 1440, 900]]) {
    const ctx = await browser.newContext({ viewport: { width, height } });
    const page = await ctx.newPage();
    const errors = [];
    page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errors.push(`${m.type()}: ${m.text()}`); });
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    await page.goto('http://127.0.0.1:5181/', { waitUntil: 'load' });
    await wait(1800);
    const total = await page.evaluate(() => document.documentElement.scrollHeight);
    for (let y = 0; y < total; y += 600) { await page.evaluate((v) => window.scrollTo(0, v), y); await wait(100); }
    await page.evaluate(() => window.scrollTo(0, 0));
    await wait(400);
    const info = await page.evaluate(() => {
      const vw = document.documentElement.clientWidth;
      const offenders = [];
      const clipped = (el) => {
        for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
          const ox = getComputedStyle(p).overflowX;
          if (ox === 'hidden' || ox === 'auto' || ox === 'scroll' || ox === 'clip') return true;
        }
        return false;
      };
      document.querySelectorAll('body *').forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.right > vw + 1 && !clipped(el)) {
          offenders.push(`${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)} right=${Math.round(r.right)}`);
        }
      });
      return { overflow: document.documentElement.scrollWidth - vw, offenders: offenders.slice(0, 8) };
    });
    results.push({ name, ...info, errors: errors.filter((e) => !e.includes('api.github.com')), height: total });
    await page.screenshot({ path: path.join(outDir, `site-${name}-hero.png`) });
    await page.screenshot({ path: path.join(outDir, `site-${name}-full.png`), fullPage: true });
    await ctx.close();
  }
} finally {
  await browser.close();
  server.kill();
}
console.log(JSON.stringify(results, null, 2));
process.exit(0);
