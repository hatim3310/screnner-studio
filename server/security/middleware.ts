import path from 'node:path';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { ActiveSession, LocalAuthManager } from './auth.js';
import type { ScrennerDatabase } from '../db/database.js';

export const SESSION_COOKIE_NAME = 'screnner_sid';

export interface AuthenticatedRequest extends Request {
  scrennerSession?: ActiveSession;
}

export type PortSource = number[] | (() => number[]);

export interface RateLimiterOptions {
  windowMs: number;
  maxRequests: number;
  bucketName: string;
  db: ScrennerDatabase;
  maxTrackedKeys?: number;
  pruneIntervalMs?: number;
  now?: () => number;
}

export type RateLimitMiddleware = RequestHandler & {
  prune: () => void;
  trackedKeyCount: () => number;
};

export interface AppRateLimiters {
  auth: RateLimitMiddleware;
  capture: RateLimitMiddleware;
  jobPoll: RateLimitMiddleware;
  jobCancel: RateLimitMiddleware;
  crawl: RateLimitMiddleware;
  exportZip: RateLimitMiddleware;
}

function resolvePorts(portSource: PortSource): number[] {
  return typeof portSource === 'function' ? portSource() : portSource;
}

export function securityHeadersMiddleware(isProduction: boolean) {
  const cspDirectives = [
    "default-src 'self'",
    isProduction ? "script-src 'self'" : "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "media-src 'none'",
    "object-src 'none'",
    "frame-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');

  return (_req: Request, res: Response, next: NextFunction): void => {
    res.removeHeader('X-Powered-By');
    res.setHeader('Content-Security-Policy', cspDirectives);
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Cache-Control', 'no-store');
    next();
  };
}

export function hostHeaderGuard(allowedPorts: PortSource, db: ScrennerDatabase) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const allowedHosts = new Set<string>(['127.0.0.1', 'localhost']);
    for (const p of resolvePorts(allowedPorts)) {
      if (Number.isInteger(p) && p > 0) {
        allowedHosts.add(`127.0.0.1:${p}`);
        allowedHosts.add(`localhost:${p}`);
      }
    }

    const rawHost = (req.headers.host ?? '').trim().toLowerCase();
    if (!allowedHosts.has(rawHost)) {
      db.logSecurityEvent(
        'DNS_REBINDING_HOST_BLOCKED',
        'blocked',
        `Rejected request with disallowed Host header: "${rawHost}"`,
        req.originalUrl,
      );
      res.status(403).json({
        error: 'Forbidden host header. SCRENNER only accepts requests on local loopback.',
        code: 'HOST_NOT_ALLOWED',
      });
      return;
    }
    next();
  };
}

export function originGuard(allowedPorts: PortSource, db: ScrennerDatabase) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const method = req.method.toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
      next();
      return;
    }

    const fetchSite = req.headers['sec-fetch-site'];
    if (typeof fetchSite === 'string' && fetchSite !== 'same-origin' && fetchSite !== 'none') {
      db.logSecurityEvent(
        'CROSS_SITE_REQUEST_BLOCKED',
        'blocked',
        `Rejected cross-site mutation with Sec-Fetch-Site: ${fetchSite}`,
        req.originalUrl,
      );
      res.status(403).json({ error: 'Cross-site requests are strictly blocked.', code: 'CROSS_SITE_BLOCKED' });
      return;
    }

    const origin = req.headers.origin;
    if (typeof origin === 'string') {
      const allowedOrigins = new Set<string>();
      for (const p of resolvePorts(allowedPorts)) {
        if (Number.isInteger(p) && p > 0) {
          allowedOrigins.add(`http://127.0.0.1:${p}`);
          allowedOrigins.add(`http://localhost:${p}`);
        }
      }

      if (!allowedOrigins.has(origin.toLowerCase())) {
        db.logSecurityEvent(
          'ORIGIN_MISMATCH_BLOCKED',
          'blocked',
          `Rejected request from disallowed Origin: ${origin}`,
          req.originalUrl,
        );
        res.status(403).json({ error: 'Origin not allowed.', code: 'ORIGIN_BLOCKED' });
        return;
      }
    }

    next();
  };
}

export function requireAuthMiddleware(auth: LocalAuthManager, db: ScrennerDatabase) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
    const cookieVal = typeof req.cookies?.[SESSION_COOKIE_NAME] === 'string' ? req.cookies[SESSION_COOKIE_NAME] : undefined;
    const session = auth.getSession(cookieVal);

    if (!session) {
      res.status(401).json({
        error: 'Session locked. Please authenticate with your local SCRENNER session token.',
        code: 'AUTH_REQUIRED',
      });
      return;
    }

    const method = req.method.toUpperCase();
    if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
      const csrfHeader = req.headers['x-csrf-token'];
      const csrfToken = typeof csrfHeader === 'string' ? csrfHeader : undefined;
      if (!auth.verifyCsrf(session, csrfToken)) {
        db.logSecurityEvent('CSRF_VALIDATION_FAILED', 'blocked', `Missing or invalid CSRF token on ${method} ${req.path}`, req.originalUrl);
        res.status(403).json({
          error: 'CSRF verification failed.',
          code: 'CSRF_INVALID',
        });
        return;
      }
    }

    req.scrennerSession = session;
    next();
  };
}

export function createRateLimiter(options: RateLimiterOptions): RateLimitMiddleware {
  const hits = new Map<string, number[]>();
  const getNow = options.now ?? (() => Date.now());
  const maxTrackedKeys = Math.max(1, options.maxTrackedKeys ?? 1000);
  const pruneIntervalMs = Math.max(1, options.pruneIntervalMs ?? Math.max(options.windowMs, 60_000));
  let lastPruneAt = getNow();

  const pruneExpired = (now: number): void => {
    const cutoff = now - options.windowMs;
    for (const [k, list] of hits.entries()) {
      const active = list.filter((t) => t > cutoff);
      if (active.length === 0) {
        hits.delete(k);
      } else if (active.length !== list.length) {
        hits.set(k, active);
      }
    }
    while (hits.size > maxTrackedKeys) {
      const oldestKey = hits.keys().next().value;
      if (oldestKey === undefined) break;
      hits.delete(oldestKey);
    }
    lastPruneAt = now;
  };

  const middleware: RateLimitMiddleware = Object.assign(
    (req: AuthenticatedRequest, res: Response, next: NextFunction): void => {
      const now = getNow();
      if (now - lastPruneAt >= pruneIntervalMs || hits.size >= maxTrackedKeys) {
        pruneExpired(now);
      }

      const key = req.scrennerSession?.sessionId ?? req.ip ?? 'local';
      const cutoff = now - options.windowMs;
      const timestamps = (hits.get(key) ?? []).filter((t) => t > cutoff);

      if (timestamps.length >= options.maxRequests) {
        if (timestamps.length === 0) {
          hits.delete(key);
        } else {
          hits.set(key, timestamps);
        }
        const oldest = timestamps[0] ?? now;
        const retryAfterSec = Math.max(1, Math.ceil((oldest + options.windowMs - now) / 1000));
        options.db.logSecurityEvent(
          'RATE_LIMIT_TRIGGERED',
          'warn',
          `Rate limit exceeded on bucket "${options.bucketName}" (${options.maxRequests} req/${options.windowMs}ms)`,
          req.originalUrl,
        );
        res.setHeader('Retry-After', String(retryAfterSec));
        res.status(429).json({
          error: `Too many requests. Please wait ${retryAfterSec}s before retrying.`,
          code: 'RATE_LIMITED',
        });
        return;
      }

      timestamps.push(now);
      // Re-insert so Map maintains LRU insertion order
      hits.delete(key);
      hits.set(key, timestamps);

      if (hits.size > maxTrackedKeys) {
        pruneExpired(now);
      }
      next();
    },
    {
      prune: () => pruneExpired(getNow()),
      trackedKeyCount: () => hits.size,
    },
  );

  return middleware;
}

export function createRateLimiters(db: ScrennerDatabase): AppRateLimiters {
  return {
    auth: createRateLimiter({
      windowMs: 60_000,
      maxRequests: 20,
      bucketName: 'auth',
      db,
    }),
    capture: createRateLimiter({
      windowMs: 60_000,
      maxRequests: 30,
      bucketName: 'capture',
      db,
    }),
    jobPoll: createRateLimiter({
      windowMs: 60_000,
      maxRequests: 240,
      bucketName: 'job-poll',
      db,
    }),
    jobCancel: createRateLimiter({
      windowMs: 60_000,
      maxRequests: 60,
      bucketName: 'job-cancel',
      db,
    }),
    crawl: createRateLimiter({
      windowMs: 60_000,
      maxRequests: 10,
      bucketName: 'crawl',
      db,
    }),
    exportZip: createRateLimiter({
      windowMs: 60_000,
      maxRequests: 15,
      bucketName: 'export-zip',
      db,
    }),
  };
}

const SAFE_FILENAME_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(png|webp|jpeg|pdf)$/;

export function resolveSafeCaptureFilePath(capturesDir: string, fileName: string): string | null {
  if (!SAFE_FILENAME_REGEX.test(fileName)) {
    return null;
  }
  const base = path.resolve(capturesDir);
  const resolved = path.resolve(base, fileName);
  const relative = path.relative(base, resolved);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    return null;
  }
  return resolved;
}
