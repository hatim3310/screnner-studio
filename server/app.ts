import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { zipSync, strToU8 } from 'fflate';
import { z } from 'zod';
import { CATEGORY_LABELS, DEVICE_PACKS, DEVICE_PRESETS } from '../shared/devices.js';
import {
  BatchExportRequestSchema,
  CaptureJobRequestSchema,
  CaptureRequestSchema,
  CrawlRequestSchema,
  CreateCustomPresetSchema,
  InspectRequestSchema,
  type SecurityPosture,
} from '../shared/schemas.js';
import { createConfig, getAllowedAppPorts, type AppConfig } from './config.js';
import { ScrennerDatabase } from './db/database.js';
import { CaptureEngine } from './engine/captureEngine.js';
import { CaptureJobCapacityError, CaptureJobManager } from './engine/captureJobs.js';
import { LocalAuthManager } from './security/auth.js';
import { validateTargetUrl } from './security/urlGuard.js';
import {
  SESSION_COOKIE_NAME,
  createRateLimiters,
  hostHeaderGuard,
  originGuard,
  requireAuthMiddleware,
  resolveSafeCaptureFilePath,
  securityHeadersMiddleware,
  type AuthenticatedRequest,
} from './security/middleware.js';

export interface AppInstance {
  app: Express;
  db: ScrennerDatabase;
  auth: LocalAuthManager;
  engine: CaptureEngine;
  jobManager: CaptureJobManager;
  close: () => Promise<void>;
}

export interface StartServerOptions extends Partial<AppConfig> {
  writeBootstrapFile?: boolean;
  quietSecrets?: boolean;
}

export interface StartedServer {
  app: Express;
  server: http.Server;
  config: AppConfig;
  port: number;
  bootstrapUrl: string;
  unlockToken: string;
  close: () => Promise<void>;
}

const UnlockBodySchema = z.object({
  token: z.string().trim().min(8).max(256),
});

const optionalQueryInt = (min: number, max: number, fallback: number) =>
  z
    .string()
    .optional()
    .transform((val, ctx) => {
      if (val === undefined || val.trim() === '') return fallback;
      const trimmed = val.trim();
      if (!/^-?\d+$/.test(trimmed)) {
        ctx.addIssue({ code: 'custom', message: 'Must be an integer.' });
        return z.NEVER;
      }
      const num = Number(trimmed);
      if (!Number.isSafeInteger(num) || num < min || num > max) {
        ctx.addIssue({ code: 'custom', message: `Must be between ${min} and ${max}.` });
        return z.NEVER;
      }
      return num;
    });

const ListCapturesQuerySchema = z.object({
  limit: optionalQueryInt(1, 200, 60),
  offset: optionalQueryInt(0, 1_000_000, 0),
  category: z
    .union([
      z.literal(''),
      z.enum(['all', 'foldable', 'mobile', 'tablet', 'laptop', 'desktop', 'tv-social']),
    ])
    .optional()
    .transform((val) => (val === undefined || val === '' ? 'all' : val)),
  search: z
    .string()
    .trim()
    .max(200)
    .optional()
    .transform((val) => (val && val.length > 0 ? val : undefined)),
});

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function sanitizeDownloadFilename(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_+/g, '_').slice(0, 100);
}

function setSessionCookie(res: Response, sessionId: string): void {
  res.cookie(SESSION_COOKIE_NAME, sessionId, {
    httpOnly: true,
    sameSite: 'strict',
    secure: false, // Localhost loopback HTTP
    path: '/',
    maxAge: 12 * 60 * 60 * 1000,
  });
}

export function createApp(config: AppConfig): AppInstance {
  const db = new ScrennerDatabase(config.dbPath);
  const auth = new LocalAuthManager(config.tokenFilePath);
  const engine = new CaptureEngine(config, db);
  const jobManager = new CaptureJobManager(engine);
  const app = express();

  app.disable('x-powered-by');
  app.use(securityHeadersMiddleware(config.isProduction));
  const getAllowedPorts = (): number[] => getAllowedAppPorts(config);
  app.use(hostHeaderGuard(getAllowedPorts, db));
  app.use(originGuard(getAllowedPorts, db));
  app.use(cookieParser());
  app.use(express.json({ limit: '512kb' }));

  const rateLimiters = createRateLimiters(db);
  const authRateLimiter = rateLimiters.auth;
  const captureRateLimiter = rateLimiters.capture;
  const jobPollRateLimiter = rateLimiters.jobPoll;
  const jobCancelRateLimiter = rateLimiters.jobCancel;
  const crawlRateLimiter = rateLimiters.crawl;
  const exportZipRateLimiter = rateLimiters.exportZip;

  // One-time cryptographic bootstrap endpoint used by the Windows desktop launcher
  app.get('/auth/bootstrap', authRateLimiter, (req: Request, res: Response) => {
    const token = typeof req.query.token === 'string' ? req.query.token : '';
    const session = auth.consumeBootstrapToken(token);
    if (!session) {
      db.logSecurityEvent('BOOTSTRAP_TOKEN_REJECTED', 'warn', 'Invalid, expired, or already used bootstrap token.');
      res.redirect('/?auth=locked');
      return;
    }
    db.logSecurityEvent('SESSION_BOOTSTRAPPED', 'info', 'Authenticated local desktop session via one-time bootstrap token.');
    setSessionCookie(res, session.sessionId);
    res.redirect('/');
  });

  app.get('/api/auth/status', (req: Request, res: Response) => {
    const cookieVal = typeof req.cookies?.[SESSION_COOKIE_NAME] === 'string' ? req.cookies[SESSION_COOKIE_NAME] : undefined;
    const session = auth.getSession(cookieVal);
    if (!session) {
      res.json({ authenticated: false });
      return;
    }
    res.json({
      authenticated: true,
      csrfToken: session.csrfToken,
    });
  });

  app.post('/api/auth/unlock', authRateLimiter, (req: Request, res: Response) => {
    const parsed = UnlockBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid session token format.' });
      return;
    }
    if (!auth.verifyUnlockToken(parsed.data.token)) {
      db.logSecurityEvent('AUTH_UNLOCK_FAILED', 'blocked', 'Rejected invalid local unlock token attempt.');
      res.status(401).json({ error: 'Invalid local session token.' });
      return;
    }
    const session = auth.createSession();
    db.logSecurityEvent('SESSION_UNLOCKED', 'info', 'Authenticated local session via unlock token.');
    setSessionCookie(res, session.sessionId);
    res.json({
      authenticated: true,
      csrfToken: session.csrfToken,
    });
  });

  // Protect all remaining /api routes with session cookie + CSRF enforcement
  const requireAuth = requireAuthMiddleware(auth, db);

  app.post('/api/auth/logout', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    auth.revokeSession(req.scrennerSession?.sessionId);
    res.clearCookie(SESSION_COOKIE_NAME, {
      path: '/',
      httpOnly: true,
      sameSite: 'strict',
      secure: false,
    });
    db.logSecurityEvent('SESSION_LOGOUT', 'info', 'User locked local SCRENNER session.');
    res.json({ ok: true });
  });

  app.post('/api/auth/rotate', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
    const { newUnlockToken, newSession } = auth.rotateAllSecrets();
    setSessionCookie(res, newSession.sessionId);
    db.logSecurityEvent('SESSION_SECRET_ROTATED', 'info', 'Rotated local unlock token and invalidated all prior sessions.');
    res.json({
      ok: true,
      csrfToken: newSession.csrfToken,
      newUnlockToken,
    });
  });

  // Device presets catalog (built-in + custom SQLite presets)
  app.get('/api/devices', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
    const customPresets = db.listCustomPresets();
    res.json({
      categories: CATEGORY_LABELS,
      presets: [...DEVICE_PRESETS, ...customPresets],
      packs: DEVICE_PACKS,
    });
  });

  app.post('/api/devices/custom', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const parsed = CreateCustomPresetSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid custom preset parameters.', issues: parsed.error.issues });
      return;
    }
    const slug = `custom-${crypto.randomBytes(4).toString('hex')}`;
    try {
      const created = db.insertCustomPreset({
        id: slug,
        ...parsed.data,
      });
      res.status(201).json({ preset: created });
    } catch (err) {
      const message = err instanceof Error && err.message.includes('UNIQUE')
        ? 'A custom preset with this name already exists.'
        : 'Unable to save custom preset.';
      res.status(409).json({ error: message });
    }
  });

  app.delete('/api/devices/custom/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const id = String(req.params.id ?? '');
    if (!/^custom-[a-f0-9]{8}$/.test(id)) {
      res.status(400).json({ error: 'Invalid custom preset identifier.' });
      return;
    }
    const deleted = db.deleteCustomPreset(id);
    if (!deleted) {
      res.status(404).json({ error: 'Custom preset not found.' });
      return;
    }
    res.json({ ok: true });
  });

  // High-resolution capture endpoint
  app.post('/api/capture', requireAuth, captureRateLimiter, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = CaptureRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid capture request parameters.', issues: parsed.error.issues });
      return;
    }

    try {
      const result = await engine.capture(parsed.data);
      res.status(result.captures.length > 0 ? 201 : 422).json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Capture operation failed.';
      res.status(400).json({ error: message });
    }
  });

  // Async cancellable capture job endpoints with live per-device progress
  app.post('/api/capture/jobs', requireAuth, captureRateLimiter, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = CaptureJobRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid capture job request parameters.', issues: parsed.error.issues });
      return;
    }

    if (!parsed.data.urls && parsed.data.url) {
      const validated = await validateTargetUrl(parsed.data.url, {
        allowLocalhost: parsed.data.allowLocalhost,
        blockedLoopbackPorts: getAllowedAppPorts(config),
      });
      if (!validated.ok) {
        db.logSecurityEvent(
          'CAPTURE_URL_BLOCKED',
          'blocked',
          `${validated.code}: ${validated.reason}`,
          parsed.data.url,
        );
        res.status(400).json({ error: validated.reason, code: validated.code });
        return;
      }
    }

    try {
      const started = jobManager.startJob(parsed.data);
      res.status(202).json(started);
    } catch (err) {
      if (err instanceof CaptureJobCapacityError) {
        res.status(429).json({ error: err.message, code: 'JOB_CAPACITY_EXCEEDED' });
        return;
      }
      const message = err instanceof Error ? err.message : 'Unable to start capture job.';
      res.status(400).json({ error: message });
    }
  });

  app.get('/api/capture/jobs/:id', requireAuth, jobPollRateLimiter, (req: AuthenticatedRequest, res: Response) => {
    const id = String(req.params.id ?? '');
    if (!UUID_REGEX.test(id)) {
      res.status(400).json({ error: 'Invalid capture job ID.' });
      return;
    }

    const job = jobManager.getJob(id);
    if (!job) {
      res.status(404).json({ error: 'Capture job not found.' });
      return;
    }

    res.json(job);
  });

  app.delete('/api/capture/jobs/:id', requireAuth, jobCancelRateLimiter, (req: AuthenticatedRequest, res: Response) => {
    const id = String(req.params.id ?? '');
    if (!UUID_REGEX.test(id)) {
      res.status(400).json({ error: 'Invalid capture job ID.' });
      return;
    }

    const job = jobManager.cancelJob(id);
    if (!job) {
      res.status(404).json({ error: 'Capture job not found.' });
      return;
    }

    res.json({ ok: true, ...job });
  });

  // Visual region / DOM element inspection endpoint
  app.post('/api/inspect', requireAuth, captureRateLimiter, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = InspectRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid inspect parameters.', issues: parsed.error.issues });
      return;
    }

    try {
      const inspection = await engine.inspectPage(parsed.data);
      res.json(inspection);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Page inspection failed.';
      res.status(400).json({ error: message });
    }
  });

  // Multi-page same-origin site crawler
  app.post('/api/crawl', requireAuth, crawlRateLimiter, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = CrawlRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid crawl parameters.', issues: parsed.error.issues });
      return;
    }

    try {
      const pages = await engine.crawlSite(parsed.data);
      res.json({ pages });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Site discovery failed.';
      res.status(400).json({ error: message });
    }
  });

  // Capture history & asset serving
  app.get('/api/captures', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const parsed = ListCapturesQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid capture query parameters.', issues: parsed.error.issues });
      return;
    }
    const result = db.listCapturesPaginated(parsed.data);
    res.json(result);
  });

  app.get('/api/captures/:id/file', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const id = String(req.params.id ?? '');
    if (!UUID_REGEX.test(id)) {
      res.status(400).json({ error: 'Invalid capture ID.' });
      return;
    }

    const record = db.getCaptureById(id);
    if (!record) {
      res.status(404).json({ error: 'Capture not found.' });
      return;
    }

    const safePath = resolveSafeCaptureFilePath(config.capturesDir, record.fileName);
    if (!safePath) {
      db.logSecurityEvent('PATH_TRAVERSAL_BLOCKED', 'critical', `Blocked unsafe capture filename lookup: ${record.fileName}`);
      res.status(403).json({ error: 'Access denied.' });
      return;
    }

    try {
      const fileData = await fs.readFile(safePath);
      const mimeMap: Record<string, string> = {
        png: 'image/png',
        webp: 'image/webp',
        jpeg: 'image/jpeg',
        pdf: 'application/pdf',
      };
      res.setHeader('Content-Type', mimeMap[record.format] ?? 'application/octet-stream');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('ETag', `"${record.sha256}"`);

      if (req.query.download === '1') {
        const niceName = sanitizeDownloadFilename(
          `screnner-${record.deviceId}-${record.width}x${record.height}-${record.dpr}x.${record.format}`,
        );
        res.setHeader('Content-Disposition', `attachment; filename="${niceName}"`);
      }

      res.send(fileData);
    } catch {
      res.status(404).json({ error: 'Capture file missing on disk.' });
    }
  });

  app.delete('/api/captures/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const id = String(req.params.id ?? '');
    if (!UUID_REGEX.test(id)) {
      res.status(400).json({ error: 'Invalid capture ID.' });
      return;
    }

    const deleted = db.deleteCapture(id);
    if (!deleted) {
      res.status(404).json({ error: 'Capture not found.' });
      return;
    }

    const safePath = resolveSafeCaptureFilePath(config.capturesDir, deleted.fileName);
    if (safePath) {
      await fs.unlink(safePath).catch(() => undefined);
    }
    res.json({ ok: true });
  });

  app.delete('/api/captures', requireAuth, async (_req: AuthenticatedRequest, res: Response) => {
    const removed = db.purgeAllCaptures();
    const batchSize = 25;
    let unlinkFailureCount = 0;
    let firstFailureDetail = '';

    for (let i = 0; i < removed.length; i += batchSize) {
      const batch = removed.slice(i, i + batchSize);
      const settled = await Promise.allSettled(
        batch.map(async (item) => {
          const safePath = resolveSafeCaptureFilePath(config.capturesDir, item.fileName);
          if (!safePath) return;
          try {
            await fs.unlink(safePath);
          } catch (err) {
            const nodeErr = err as NodeJS.ErrnoException;
            if (nodeErr.code !== 'ENOENT') {
              throw err;
            }
          }
        }),
      );

      for (const outcome of settled) {
        if (outcome.status === 'rejected') {
          unlinkFailureCount += 1;
          if (!firstFailureDetail) {
            firstFailureDetail =
              outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason);
          }
        }
      }
    }

    if (unlinkFailureCount > 0) {
      db.logSecurityEvent(
        'PURGE_FILE_UNLINK_WARN',
        'warn',
        `Purge removed DB rows, but ${unlinkFailureCount} file(s) failed to unlink: ${firstFailureDetail}`,
      );
    }

    db.logSecurityEvent('LOCAL_DATA_PURGED', 'info', `Purged ${removed.length} local capture(s) from disk and SQLite.`);
    res.json({ ok: true, deletedCount: removed.length });
  });

  // Zero-dependency ZIP bundle export
  app.post('/api/captures/export-zip', requireAuth, exportZipRateLimiter, async (req: AuthenticatedRequest, res: Response) => {
    const parsed = BatchExportRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid capture export selection.' });
      return;
    }

    const records = db.getCapturesByIds(parsed.data.captureIds);
    if (records.length === 0) {
      res.status(404).json({ error: 'No matching captures found.' });
      return;
    }

    const zipEntries: Record<string, Uint8Array> = {};
    const manifest: Array<Record<string, unknown>> = [];

    for (let i = 0; i < records.length; i += 1) {
      const rec = records[i];
      if (!rec) continue;
      const safePath = resolveSafeCaptureFilePath(config.capturesDir, rec.fileName);
      if (!safePath) continue;
      try {
        const bytes = await fs.readFile(safePath);
        const entryName = sanitizeDownloadFilename(
          `${String(i + 1).padStart(2, '0')}_${rec.deviceId}_${rec.width}x${rec.height}_${rec.dpr}x_${rec.mode}.${rec.format}`,
        );
        zipEntries[entryName] = new Uint8Array(bytes);
        manifest.push({
          file: entryName,
          url: rec.normalizedUrl,
          pageTitle: rec.pageTitle,
          device: rec.deviceName,
          viewport: `${rec.width}x${rec.height}`,
          outputPixels: `${rec.outputWidth}x${rec.outputHeight}`,
          dpr: rec.dpr,
          orientation: rec.orientation,
          mode: rec.mode,
          sha256: rec.sha256,
          createdAt: rec.createdAt,
        });
      } catch {
        // Skip missing file
      }
    }

    zipEntries['manifest.json'] = strToU8(JSON.stringify({ exportedAt: new Date().toISOString(), count: manifest.length, captures: manifest }, null, 2));
    const archiveBytes = zipSync(zipEntries, { level: 6 });

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="screnner-bundle-${Date.now()}.zip"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(Buffer.from(archiveBytes));
  });

  // Security posture & audit log endpoint
  app.get('/api/security/posture', requireAuth, (_req: AuthenticatedRequest, res: Response) => {
    const stats = db.getCaptureStats();
    const posture: SecurityPosture = {
      boundHost: config.host,
      port: config.port,
      sessionAuthenticated: true,
      csrfEnforced: true,
      ssrfFirewallActive: true,
      dnsRebindingProtection: true,
      browserSandboxActive: true,
      totalBlockedAttempts: db.countBlockedSecurityEvents(),
      totalCaptures: stats.totalCaptures,
      storageBytes: stats.storageBytes,
    };
    const events = db.listSecurityEvents(40);
    res.json({ posture, events });
  });

  // Serve built client bundle in production
  const clientDistDir = config.clientDistDir;
  const clientIndexPath = path.join(clientDistDir, 'index.html');
  if (fsSync.existsSync(clientIndexPath)) {
    app.use(express.static(clientDistDir, { index: false, maxAge: '1h' }));
    app.get('*', (req: Request, res: Response, next: NextFunction) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/auth/')) {
        next();
        return;
      }
      res.sendFile(clientIndexPath);
    });
  }

  // Fallback 404 for unknown API paths
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Global error handler — never leak internal stack traces
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    db.logSecurityEvent('SERVER_ERROR', 'warn', err.message.slice(0, 200));
    res.status(500).json({ error: 'Internal server error.' });
  });

  return {
    app,
    db,
    auth,
    engine,
    jobManager,
    close: async () => {
      await jobManager.shutdown();
      await engine.shutdown();
      db.close();
    },
  };
}

function listenOnLoopback(app: Express, host: string, port: number): Promise<http.Server> {
  return new Promise<http.Server>((resolve, reject) => {
    const server = http.createServer(app);
    const onError = (err: Error) => {
      server.removeListener('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.removeListener('error', onError);
      resolve(server);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, host);
  });
}

export async function startServer(options?: StartServerOptions): Promise<StartedServer> {
  const writeBootstrapFile = options?.writeBootstrapFile !== false;
  const quietSecrets = options?.quietSecrets === true;
  const config = createConfig(options);
  const instance = createApp(config);

  let server: http.Server;
  try {
    server = await listenOnLoopback(instance.app, config.host, config.port);
  } catch (err) {
    const nodeErr = err as NodeJS.ErrnoException;
    if (nodeErr.code === 'EADDRINUSE' && config.port !== 0) {
      if (!quietSecrets) {
        console.warn(`Port ${config.port} is already in use; falling back to an ephemeral loopback port.`);
      }
      try {
        server = await listenOnLoopback(instance.app, config.host, 0);
      } catch (fallbackErr) {
        await instance.close().catch(() => undefined);
        throw fallbackErr;
      }
    } else {
      await instance.close().catch(() => undefined);
      throw err;
    }
  }

  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    server.close();
    await instance.close().catch(() => undefined);
    throw new Error('Failed to determine bound loopback port.');
  }

  const boundPort = addr.port;
  config.port = boundPort;

  const baseUrl = `http://${config.host}:${boundPort}`;
  const bootstrapUrl = `${baseUrl}/auth/bootstrap?token=${encodeURIComponent(instance.auth.getBootstrapToken())}`;
  const unlockToken = instance.auth.getUnlockToken();
  const bootFile = path.join(config.dataDir, 'bootstrap.url');

  if (writeBootstrapFile) {
    fsSync.writeFileSync(bootFile, `${bootstrapUrl}\n`, { encoding: 'utf8', mode: 0o600 });
  }

  if (!quietSecrets) {
    console.log('');
    console.log('==================================================================');
    console.log('  SCRENNER STUDIO — SECURE HIGH-RESOLUTION RESPONSIVE ENGINE');
    console.log('==================================================================');
    console.log(`  Bound Loopback : ${baseUrl} (127.0.0.1 ONLY)`);
    console.log(`  One-Time Open  : ${bootstrapUrl}`);
    console.log(`  Session Token  : ${unlockToken}`);
    console.log(`  Token Stored   : ${config.tokenFilePath}`);
    console.log('==================================================================');
    console.log('');
  }

  let closed = false;
  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;

    await new Promise<void>((resolve) => {
      if (typeof server.closeAllConnections === 'function') {
        server.closeAllConnections();
      }
      server.close(() => resolve());
    });

    if (writeBootstrapFile) {
      await fs.unlink(bootFile).catch(() => undefined);
    }

    await instance.close();
  };

  return {
    app: instance.app,
    server,
    config,
    port: boundPort,
    bootstrapUrl,
    unlockToken,
    close,
  };
}
