import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const outDir = process.argv[2];
const server = spawn(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview'], { cwd: root, stdio: 'ignore' });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
await wait(2500);
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto('http://127.0.0.1:5181/', { waitUntil: 'load' });
  await wait(1500);
  const top = await page.evaluate(() => document.querySelector('#how').getBoundingClientRect().top + window.scrollY);
  const out = [];
  for (const [label, offset] of [['step1', 80], ['step2', 1100], ['step3', 2100]]) {
    await page.evaluate((y) => window.scrollTo(0, y), top + offset);
    await wait(1200);
    const vis = await page.evaluate(() =>
      [...document.querySelectorAll('[data-panel]')].map((p) => Number(getComputedStyle(p).opacity).toFixed(2)),
    );
    out.push({ label, panelOpacity: vis });
    await page.screenshot({ path: path.join(outDir, `how-${label}.png`) });
  }
  // lab interaction
  await page.evaluate(() => document.querySelector('#devices').scrollIntoView());
  await wait(800);
  await page.getByRole('radio', { name: /Desktop 4K UHD/ }).click();
  await wait(900);
  const readout = await page.locator('[aria-live="polite"]').allInnerTexts();
  out.push({ labAfterClick: readout });
  await page.screenshot({ path: path.join(outDir, 'lab-4k.png') });
  console.log(JSON.stringify(out, null, 2));
} finally {
  await browser.close();
  server.kill();
}
process.exit(0);
