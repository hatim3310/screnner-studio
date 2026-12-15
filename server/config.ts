import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface AppConfig {
  host: '127.0.0.1';
  port: number;
  devClientPort: number;
  dataDir: string;
  capturesDir: string;
  dbPath: string;
  tokenFilePath: string;
  clientDistDir: string;
  browserExecutablePath?: string;
  maxConcurrentCaptures: number;
  maxCapturePixelArea: number;
  navigationTimeoutMs: number;
  isProduction: boolean;
}

export function getAllowedAppPorts(
  config: Pick<AppConfig, 'port' | 'devClientPort' | 'isProduction'>,
): number[] {
  const ports: number[] = [];
  if (Number.isInteger(config.port) && config.port > 0) {
    ports.push(config.port);
  }
  if (!config.isProduction && Number.isInteger(config.devClientPort) && config.devClientPort > 0) {
    ports.push(config.devClientPort);
  }
  return Array.from(new Set(ports));
}

function resolvePort(overridePort?: number): number {
  if (overridePort !== undefined) {
    if (!Number.isInteger(overridePort) || overridePort < 0 || overridePort > 65535) {
      throw new RangeError(`Invalid server port: ${String(overridePort)}`);
    }
    return overridePort;
  }

  const rawEnv = process.env.SCRENNER_PORT;
  if (rawEnv !== undefined && rawEnv.trim() !== '') {
    const parsed = Number(rawEnv.trim());
    if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 65535) {
      return parsed;
    }
  }

  return 4177;
}

function resolveDefaultPackagedDataDir(): string {
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA?.trim() || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(localAppData, 'SCRENNER');
  }
  return path.join(os.homedir(), '.screnner');
}

function resolveDataDir(overrideDataDir?: string): string {
  const explicit = overrideDataDir?.trim();
  if (explicit) return explicit;

  const envDir = process.env.SCRENNER_DATA_DIR?.trim();
  if (envDir) return envDir;

  if (process.env.SCRENNER_PACKAGED === '1') {
    return resolveDefaultPackagedDataDir();
  }

  return path.resolve(process.cwd(), '.screnner');
}

function resolveClientDistDir(overrideClientDistDir?: string): string {
  const explicit = overrideClientDistDir?.trim();
  if (explicit) return path.resolve(explicit);

  const envDist = process.env.SCRENNER_CLIENT_DIST_DIR?.trim();
  if (envDist) return path.resolve(envDist);

  const moduleDir =
    typeof import.meta.dirname === 'string'
      ? import.meta.dirname
      : path.dirname(fileURLToPath(import.meta.url));

  const candidates = [
    path.resolve(moduleDir, '..', '..', 'dist-client'), // dist-server/server/config.js -> dist-client
    path.resolve(moduleDir, '..', 'dist-client'),       // server/config.ts -> dist-client
    path.resolve(process.cwd(), 'dist-client'),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'index.html'))) {
      return candidate;
    }
  }

  return path.resolve(process.cwd(), 'dist-client');
}

export function createConfig(overrides?: Partial<AppConfig>): AppConfig {
  const port = resolvePort(overrides?.port);
  const dataDir = resolveDataDir(overrides?.dataDir);
  const capturesDir = overrides?.capturesDir?.trim() || path.join(dataDir, 'captures');
  const dbPath = overrides?.dbPath?.trim() || path.join(dataDir, 'screnner.db');
  const tokenFilePath = overrides?.tokenFilePath?.trim() || path.join(dataDir, 'session.token');
  const clientDistDir = resolveClientDistDir(overrides?.clientDistDir);
  const browserExecutablePath =
    overrides?.browserExecutablePath?.trim() || process.env.SCRENNER_BROWSER_PATH?.trim() || undefined;
  const isProduction = overrides?.isProduction ?? process.env.NODE_ENV === 'production';

  fs.mkdirSync(capturesDir, { recursive: true, mode: 0o700 });

  return {
    host: '127.0.0.1',
    port,
    devClientPort: overrides?.devClientPort ?? 5173,
    dataDir,
    capturesDir,
    dbPath,
    tokenFilePath,
    clientDistDir,
    browserExecutablePath,
    maxConcurrentCaptures: overrides?.maxConcurrentCaptures ?? 2,
    maxCapturePixelArea: overrides?.maxCapturePixelArea ?? 42_000_000,
    navigationTimeoutMs: overrides?.navigationTimeoutMs ?? 25_000,
    isProduction,
  };
}
