import http, { type IncomingMessage, type ServerResponse } from 'node:http';

export interface FixtureServerHandle {
  readonly port: number;
  readonly baseUrl: string;
  url(routePath: string): string;
  close(): Promise<void>;
}

function htmlResponse(res: ServerResponse, html: string, status = 200): void {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(html);
}

function renderHomePage(port: number): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Fixture Home — SCRENNER Test</title>
  <style>
    :root {
      --bg: #ffffff;
      --fg: #111827;
      --accent: #2563eb;
      --card-bg: #f3f4f6;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #0b0f17;
        --fg: #f9fafb;
        --accent: #f97316;
        --card-bg: #1e293b;
      }
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: system-ui, sans-serif;
      background: var(--bg);
      color: var(--fg);
      line-height: 1.5;
    }
    header, main, footer { padding: 24px; max-width: 1100px; margin: 0 auto; }
    nav { display: flex; gap: 16px; flex-wrap: wrap; }
    #hero { padding: 48px 24px; background: var(--card-bg); border: 2px solid var(--accent); margin-bottom: 32px; }
    #pricing { padding: 48px 24px; background: var(--card-bg); min-height: 420px; margin-bottom: 32px; }
    .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; }
    @media (max-width: 600px) {
      .grid { grid-template-columns: 1fr; }
      #hero { padding: 24px 16px; }
    }
  </style>
</head>
<body>
  <header id="site-header">
    <h1>SCRENNER Fixture Home</h1>
    <nav>
      <a href="/crawl/">Crawl Root</a>
      <a href="/crawl/about">About</a>
      <a href="/tall">Tall Page</a>
      <a href="/spa">SPA Page</a>
      <a href="https://example.org/external">External Link</a>
    </nav>
  </header>
  <main>
    <section id="hero">
      <h2>Hero Banner</h2>
      <p>Deterministic responsive page on port ${port}.</p>
    </section>
    <section id="pricing">
      <h2>Pricing Tiers</h2>
      <div class="grid">
        <article><h3>Starter</h3><p>$0/mo</p></article>
        <article><h3>Studio</h3><p>$29/mo</p></article>
        <article><h3>Enterprise</h3><p>$99/mo</p></article>
      </div>
    </section>
  </main>
  <footer id="site-footer">
    <p>Fixture Footer — Localhost Loopback Test Server</p>
  </footer>
</body>
</html>`;
}

function renderTallPage(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Tall Document — SCRENNER Test</title>
  <style>
    :root { --bg: #fafafa; --fg: #111111; }
    @media (prefers-color-scheme: dark) {
      :root { --bg: #111318; --fg: #f4f4f5; }
    }
    body {
      margin: 0;
      min-height: 22000px;
      position: relative;
      background: var(--bg);
      color: var(--fg);
      font-family: system-ui, sans-serif;
    }
    .marker {
      position: absolute;
      left: 24px;
      right: 24px;
      padding: 20px;
      border: 2px solid #ff4d00;
    }
    #top-marker { top: 20px; }
    #mid-marker { top: 11000px; }
    #bottom-marker { top: 21500px; }
  </style>
</head>
<body>
  <main>
    <section id="top-marker" class="marker"><h1>Top Marker (0px)</h1></section>
    <section id="mid-marker" class="marker"><h2>Middle Marker (11000px)</h2></section>
    <section id="bottom-marker" class="marker"><h2>Bottom Marker (21500px)</h2><p id="lazy-status">pending</p></section>
  </main>
  <script>
    const obs = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          document.getElementById('lazy-status').textContent = 'loaded';
        }
      }
    });
    obs.observe(document.getElementById('bottom-marker'));
  </script>
</body>
</html>`;
}

function renderSpaPage(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>SPA App — SCRENNER Test</title>
</head>
<body>
  <div id="app">Loading SPA...</div>
  <script>
    setTimeout(() => {
      const app = document.getElementById('app');
      if (!app) return;
      app.innerHTML = [
        '<header><h1>SPA Hydrated</h1></header>',
        '<nav>',
        '  <a href="/spa#/about">Hash About</a>',
        '  <a href="/spa#/pricing">Hash Pricing</a>',
        '  <a href="/spa/subroute">SPA Subroute</a>',
        '</nav>',
        '<main><section id="spa-content"><p>Client-rendered content ready.</p></section></main>',
      ].join('');
    }, 250);
  </script>
</body>
</html>`;
}

function renderNestedDomPage(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Nested DOM — SCRENNER Test</title>
  <style>
    body { margin: 0; font-family: system-ui, sans-serif; padding: 24px; background: #0f172a; color: #f8fafc; }
    .spacer { height: 1400px; border: 1px dashed #475569; padding: 16px; }
    section { padding: 32px; background: #1e293b; border: 2px solid #f97316; margin-bottom: 32px; }
  </style>
</head>
<body>
  <header><h1>Nested DOM & Scroll Offset Fixture</h1></header>
  <div class="spacer">Below-the-fold spacer (1400px)</div>
  <div class="l1">
    <div class="l2">
      <div class="l3">
        <div class="l4">
          <div class="l5">
            <section>
              <h2>Deep Card 1</h2>
              <p>Deeply nested section one without ID.</p>
            </section>
            <section>
              <h2>Deep Card 2</h2>
              <p>Deeply nested section two without ID.</p>
            </section>
          </div>
        </div>
      </div>
    </div>
  </div>
</body>
</html>`;
}

function renderSubresourceSsrfPage(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Subresource SSRF Test</title>
</head>
<body>
  <h1>Subresource SSRF Probe Page</h1>
  <img src="http://169.254.169.254/latest/meta-data/" alt="imds-probe" />
  <script>
    fetch('http://192.168.1.1/').catch(() => undefined);
    try {
      const ws = new WebSocket('ws://127.0.0.1:8080');
      ws.onerror = () => undefined;
    } catch {}
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    }
  </script>
</body>
</html>`;
}

function renderSpecialCharsPage(): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Test &amp; Quote 'Single' "Double" &lt;Tag&gt;</title>
</head>
<body>
  <main>
    <h1>Special Characters: &amp; &lt; &gt; ' "</h1>
    <p>Verifies Canvas2D framed title &amp; URL rendering without HTML entity escaping.</p>
  </main>
</body>
</html>`;
}

export async function startFixtureServer(forbiddenPorts: number[] = [5173]): Promise<FixtureServerHandle> {
  const forbidden = new Set<number>(forbiddenPorts);

  const createAndListen = (): Promise<http.Server> =>
    new Promise((resolve, reject) => {
      let port = 0;
      const server = http.createServer((req: IncomingMessage, res: ServerResponse) => {
        const reqUrl = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
        const pathname = reqUrl.pathname;

        switch (pathname) {
          case '/':
            htmlResponse(res, renderHomePage(port));
            return;
          case '/tall':
            htmlResponse(res, renderTallPage());
            return;
          case '/spa':
            htmlResponse(res, renderSpaPage());
            return;
          case '/spa/subroute':
            htmlResponse(
              res,
              '<!doctype html><html><head><title>SPA Subroute — SCRENNER Test</title></head><body><h1>SPA Subroute</h1></body></html>',
            );
            return;
          case '/nested-dom':
            htmlResponse(res, renderNestedDomPage());
            return;
          case '/crawl':
          case '/crawl/':
            htmlResponse(
              res,
              `<!doctype html><html><head><title>Crawl Index — SCRENNER Test</title></head><body>
                <h1>Crawl Root</h1>
                <nav>
                  <a href="/crawl/about">About</a>
                  <a href="/crawl/docs">Docs</a>
                  <a href="https://example.org/out">External Out</a>
                  <a href="/crawl/binary.bin">Binary Download</a>
                </nav>
              </body></html>`,
            );
            return;
          case '/crawl/about':
            htmlResponse(
              res,
              `<!doctype html><html><head><title>Crawl About — SCRENNER Test</title></head><body>
                <h1>About Page</h1><a href="/crawl/">Back</a>
              </body></html>`,
            );
            return;
          case '/crawl/docs':
            htmlResponse(
              res,
              `<!doctype html><html><head><title>Crawl Docs — SCRENNER Test</title></head><body>
                <h1>Docs Hub</h1>
                <a href="/crawl/docs/api">API Reference</a>
                <a href="/crawl/#fragment">Root Fragment</a>
              </body></html>`,
            );
            return;
          case '/crawl/docs/api':
            htmlResponse(
              res,
              `<!doctype html><html><head><title>Crawl Docs API — SCRENNER Test</title></head><body>
                <h1>API Docs (Depth 2)</h1>
              </body></html>`,
            );
            return;
          case '/crawl/binary.bin':
            res.writeHead(200, {
              'Content-Type': 'application/octet-stream',
              'Content-Length': '8',
            });
            res.end(Buffer.from([0x00, 0x01, 0x02, 0x03, 0xde, 0xad, 0xbe, 0xef]));
            return;
          case '/redirect-loopback':
            res.writeHead(302, { Location: `http://127.0.0.1:${port}/` });
            res.end();
            return;
          case '/redirect-imds':
            res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data/' });
            res.end();
            return;
          case '/redirect-private':
            res.writeHead(302, { Location: 'http://10.0.0.1/' });
            res.end();
            return;
          case '/redirect-ipv6':
            res.writeHead(302, { Location: 'http://[::ffff:127.0.0.1]/' });
            res.end();
            return;
          case '/subresource-ssrf':
            htmlResponse(res, renderSubresourceSsrfPage());
            return;
          case '/sw.js':
            res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
            res.end('self.addEventListener("install", () => {});');
            return;
          case '/special-chars':
            htmlResponse(res, renderSpecialCharsPage());
            return;
          default:
            htmlResponse(
              res,
              '<!doctype html><html><head><title>404 Not Found</title></head><body><h1>Not Found</h1></body></html>',
              404,
            );
            return;
        }
      });

      server.on('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (!addr || typeof addr === 'string') {
          server.close(() => reject(new Error('Failed to resolve fixture server port.')));
          return;
        }
        port = addr.port;
        resolve(server);
      });
    });

  let server: http.Server | null = null;
  let boundPort = 0;

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const candidate = await createAndListen();
    const addr = candidate.address();
    if (addr && typeof addr !== 'string' && !forbidden.has(addr.port)) {
      server = candidate;
      boundPort = addr.port;
      break;
    }
    await new Promise<void>((res) => candidate.close(() => res()));
  }

  if (!server || boundPort === 0) {
    throw new Error('Could not bind fixture server to an unused non-conflicting port.');
  }

  const baseUrl = `http://127.0.0.1:${boundPort}`;
  return {
    port: boundPort,
    baseUrl,
    url(routePath: string): string {
      const normalized = routePath.startsWith('/') ? routePath : `/${routePath}`;
      return `${baseUrl}${normalized}`;
    },
    close(): Promise<void> {
      return new Promise((resolve) => {
        server?.close(() => resolve());
      });
    },
  };
}
