import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createApp,
  startServer,
  type AppInstance,
  type StartedServer,
  type StartServerOptions,
} from './app.js';
import { createConfig, getAllowedAppPorts, type AppConfig } from './config.js';

export {
  createApp,
  createConfig,
  getAllowedAppPorts,
  startServer,
  type AppConfig,
  type AppInstance,
  type StartedServer,
  type StartServerOptions,
};

export function isMainModule(
  moduleUrl: string = import.meta.url,
  entryArg: string | undefined = process.argv[1],
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (!entryArg) return false;
  const pathMod = platform === 'win32' ? path.win32 : path.posix;
  const rawModulePath = fileURLToPath(moduleUrl, { windows: platform === 'win32' });
  try {
    if (platform === process.platform) {
      const modulePath = fs.realpathSync(rawModulePath);
      const entryPath = fs.realpathSync(pathMod.resolve(entryArg));
      return platform === 'win32'
        ? modulePath.toLowerCase() === entryPath.toLowerCase()
        : modulePath === entryPath;
    }
  } catch {
    // Fall back to lexical normalization below when files do not exist on disk
  }
  const modulePath = pathMod.normalize(rawModulePath);
  const entryPath = pathMod.resolve(entryArg);
  return platform === 'win32'
    ? modulePath.toLowerCase() === entryPath.toLowerCase()
    : modulePath === entryPath;
}

async function main(): Promise<void> {
  const handle = await startServer({
    writeBootstrapFile: true,
    quietSecrets: false,
  });

  let shuttingDown = false;
  const gracefulShutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    await handle.close().catch(() => undefined);
    process.exit(0);
  };

  process.on('SIGINT', gracefulShutdown);
  process.on('SIGTERM', gracefulShutdown);
}

if (isMainModule()) {
  main().catch((err) => {
    console.error('SCRENNER failed to start:', err);
    process.exit(1);
  });
}
