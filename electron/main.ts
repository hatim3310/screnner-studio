import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, BrowserWindow, Menu, session, type WebContents } from 'electron';

interface StartServerOptions {
  host?: '127.0.0.1';
  port?: number;
  devClientPort?: number;
  dataDir?: string;
  capturesDir?: string;
  dbPath?: string;
  tokenFilePath?: string;
  clientDistDir?: string;
  browserExecutablePath?: string;
  maxConcurrentCaptures?: number;
  maxCapturePixelArea?: number;
  navigationTimeoutMs?: number;
  isProduction?: boolean;
  writeBootstrapFile?: boolean;
  quietSecrets?: boolean;
}

interface StartedServer {
  port: number;
  bootstrapUrl: string;
  close: () => Promise<void>;
}

interface ServerModule {
  startServer: (options?: StartServerOptions) => Promise<StartedServer>;
}

interface SmokeRendererReport {
  title: string;
  rootMounted: boolean;
  authenticated: boolean;
  hasDesktopBridge: boolean;
  hasNodeRequire: boolean;
  hasNodeProcess: boolean;
}

const isSmokeTest = process.env.SCRENNER_SMOKE_TEST === '1';
const gotSingleInstanceLock = app.requestSingleInstanceLock();

let mainWindow: BrowserWindow | null = null;
let activeServer: StartedServer | null = null;
let shuttingDown = false;
let createdSmokeTempDir: string | null = null;

function resolveDataDirectory(): string {
  const envDataDir = process.env.SCRENNER_DATA_DIR?.trim();
  if (envDataDir) {
    return path.resolve(envDataDir);
  }

  if (isSmokeTest) {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'screnner-smoke-'));
    createdSmokeTempDir = tempDir;
    return tempDir;
  }

  if (app.isPackaged) {
    const localAppData =
      process.env.LOCALAPPDATA?.trim() ||
      path.join(os.homedir(), 'AppData', 'Local');
    return path.join(localAppData, 'SCRENNER');
  }

  return path.join(process.cwd(), '.screnner');
}

function resolveUserDataDirectory(dataDir: string): string {
  const explicitUserDataDir = process.env.SCRENNER_USER_DATA_DIR?.trim();
  if (explicitUserDataDir) {
    return path.resolve(explicitUserDataDir);
  }
  return isSmokeTest ? path.join(dataDir, 'electron-userdata') : dataDir;
}

function resolveIconPath(): string | undefined {
  const candidates = [
    path.join(process.resourcesPath, 'icon.ico'),
    path.join(app.getAppPath(), 'packaging', 'icons', 'icon.ico'),
    path.join(process.cwd(), 'packaging', 'icons', 'icon.ico'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

function configureBundledBrowserPath(): void {
  if (process.env.PLAYWRIGHT_BROWSERS_PATH?.trim()) {
    return;
  }

  const candidates = [
    path.join(process.resourcesPath, 'playwright-browsers'),
    path.join(app.getAppPath(), 'packaging', 'playwright-browsers'),
    path.join(process.cwd(), 'packaging', 'playwright-browsers'),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      process.env.PLAYWRIGHT_BROWSERS_PATH = candidate;
      return;
    }
  }
}

export function isAllowedLoopbackUrl(rawUrl: string, expectedPort: number): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === 'http:' &&
      parsed.hostname === '127.0.0.1' &&
      parsed.port === String(expectedPort)
    );
  } catch {
    return false;
  }
}

export function isAllowedCapturePopupUrl(rawUrl: string, expectedPort: number): boolean {
  if (!isAllowedLoopbackUrl(rawUrl, expectedPort)) {
    return false;
  }
  try {
    const parsed = new URL(rawUrl);
    return parsed.pathname.startsWith('/api/captures/');
  } catch {
    return false;
  }
}

function buildHardenedWebPreferences(): Electron.WebPreferences {
  return {
    preload: path.join(import.meta.dirname, 'preload.cjs'),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    webSecurity: true,
    allowRunningInsecureContent: false,
    experimentalFeatures: false,
    devTools: !app.isPackaged && !isSmokeTest,
  };
}

function attachWindowSecurityGuards(contents: WebContents, expectedPort: number): void {
  contents.on('will-navigate', (event, targetUrl) => {
    if (!isAllowedLoopbackUrl(targetUrl, expectedPort)) {
      event.preventDefault();
    }
  });

  contents.on('will-redirect', (event, targetUrl) => {
    if (!isAllowedLoopbackUrl(targetUrl, expectedPort)) {
      event.preventDefault();
    }
  });

  contents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });

  contents.setWindowOpenHandler(({ url }) => {
    if (isAllowedCapturePopupUrl(url, expectedPort)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          title: 'SCRENNER — Capture Preview',
          icon: resolveIconPath(),
          autoHideMenuBar: true,
          webPreferences: buildHardenedWebPreferences(),
        },
      };
    }
    return { action: 'deny' };
  });

  contents.on('did-create-window', (childWindow) => {
    childWindow.setMenuBarVisibility(false);
    attachWindowSecurityGuards(childWindow.webContents, expectedPort);
  });
}

async function cleanupAndExit(exitCode: number): Promise<void> {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;

  if (activeServer) {
    const serverToClose = activeServer;
    activeServer = null;
    await serverToClose.close().catch(() => undefined);
  }

  if (createdSmokeTempDir) {
    const dirToDelete = createdSmokeTempDir;
    createdSmokeTempDir = null;
    fs.rmSync(dirToDelete, { recursive: true, force: true });
  }

  app.exit(exitCode);
}

async function runDesktopApp(): Promise<void> {
  const dataDir = resolveDataDirectory();
  const userDataDir = resolveUserDataDirectory(dataDir);

  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  fs.mkdirSync(userDataDir, { recursive: true, mode: 0o700 });

  app.setPath('userData', userDataDir);

  if (app.isPackaged || isSmokeTest) {
    process.env.SCRENNER_PACKAGED = '1';
  }

  // Must run BEFORE importing dist-server/server/index.js because playwright-core caches PLAYWRIGHT_BROWSERS_PATH at load time.
  configureBundledBrowserPath();

  const serverEntryPath = path.join(app.getAppPath(), 'dist-server', 'server', 'index.js');
  const serverModule = (await import(pathToFileURL(serverEntryPath).href)) as ServerModule;

  const started = await serverModule.startServer({
    port: 0,
    dataDir,
    isProduction: true,
    writeBootstrapFile: false,
    quietSecrets: true,
  });
  activeServer = started;

  Menu.setApplicationMenu(null);
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });
  session.defaultSession.setPermissionCheckHandler(() => false);

  const window = new BrowserWindow({
    title: 'SCRENNER',
    width: 1440,
    height: 920,
    minWidth: 375,
    minHeight: 600,
    icon: resolveIconPath(),
    autoHideMenuBar: true,
    show: false,
    backgroundColor: '#0c0d10',
    webPreferences: buildHardenedWebPreferences(),
  });
  mainWindow = window;

  attachWindowSecurityGuards(window.webContents, started.port);

  window.once('ready-to-show', () => {
    if (!isSmokeTest && !window.isDestroyed()) {
      window.show();
    }
  });

  window.on('closed', () => {
    if (mainWindow === window) {
      mainWindow = null;
    }
  });

  await window.loadURL(started.bootstrapUrl);

  if (isSmokeTest) {
    const loadedUrl = window.webContents.getURL();
    if (!isAllowedLoopbackUrl(loadedUrl, started.port)) {
      throw new Error(`Smoke test landed on unexpected URL: ${loadedUrl}`);
    }

    const rendererReport = (await window.webContents.executeJavaScript(
      `(() => {
        const root = document.getElementById('root');
        return fetch('/api/auth/status', { credentials: 'same-origin' })
          .then((res) => res.json())
          .then((authJson) => ({
            title: document.title,
            rootMounted: Boolean(root && root.childElementCount > 0),
            authenticated: Boolean(authJson && authJson.authenticated === true),
            hasDesktopBridge: Boolean(window.scrennerDesktop && window.scrennerDesktop.isDesktop === true),
            hasNodeRequire: typeof window.require !== 'undefined',
            hasNodeProcess: typeof window.process !== 'undefined',
          }));
      })()`,
      true,
    )) as SmokeRendererReport;

    const bootstrapFileWritten = fs.existsSync(path.join(dataDir, 'bootstrap.url'));

    if (
      !rendererReport.title.includes('SCRENNER') ||
      !rendererReport.rootMounted ||
      !rendererReport.authenticated ||
      !rendererReport.hasDesktopBridge ||
      rendererReport.hasNodeRequire ||
      rendererReport.hasNodeProcess ||
      bootstrapFileWritten
    ) {
      throw new Error(
        `Smoke test assertions failed: ${JSON.stringify({
          ...rendererReport,
          bootstrapFileWritten,
        })}`,
      );
    }

    const summary = {
      ok: true,
      port: started.port,
      title: rendererReport.title,
      dataDir,
      bootstrapFileWritten,
      authenticated: rendererReport.authenticated,
      rootMounted: rendererReport.rootMounted,
      hasDesktopBridge: rendererReport.hasDesktopBridge,
      playwrightBrowsersPathConfigured: Boolean(process.env.PLAYWRIGHT_BROWSERS_PATH?.trim()),
    };

    process.stdout.write(`${JSON.stringify(summary)}\n`);
    await cleanupAndExit(0);
  }
}

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  const initialDataDir = resolveDataDirectory();
  app.setPath('userData', resolveUserDataDirectory(initialDataDir));

  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) {
        mainWindow.restore();
      }
      mainWindow.focus();
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      void cleanupAndExit(0);
    }
  });

  app.on('before-quit', (event) => {
    if (!shuttingDown && activeServer) {
      event.preventDefault();
      void cleanupAndExit(0);
    }
  });

  process.on('SIGINT', () => {
    void cleanupAndExit(0);
  });

  process.on('SIGTERM', () => {
    void cleanupAndExit(0);
  });

  app.whenReady().then(() => {
    void runDesktopApp().catch((err: unknown) => {
      const message = err instanceof Error ? err.stack || err.message : String(err);
      process.stderr.write(`SCRENNER desktop startup error: ${message}\n`);
      void cleanupAndExit(1);
    });
  });
}
