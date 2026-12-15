import type dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import zlib from 'node:zlib';
import {
  validateTargetUrl,
  type ResolvedIpRecord,
  type UrlValidationOptions,
} from './urlGuard.js';

export const DEFAULT_MAX_REDIRECTS = 10;
export const DEFAULT_MAX_RESPONSE_BYTES = 32 * 1024 * 1024; // 32 MB
export const DEFAULT_REQUEST_TIMEOUT_MS = 25_000;

const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);

const STRIPPED_REQUEST_HEADERS = new Set([
  'host',
  'content-length',
  'connection',
  'keep-alive',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'accept-encoding',
]);

const STRIPPED_BODY_HEADERS = new Set([
  'content-encoding',
  'content-language',
  'content-length',
  'content-location',
  'content-type',
]);

const STRIPPED_RESPONSE_HEADERS = new Set([
  'content-encoding',
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'proxy-connection',
]);

export class SsrfBlockedError extends Error {
  public readonly code: string;
  public readonly targetUrl: string;

  constructor(code: string, message: string, targetUrl: string) {
    super(message);
    this.name = 'SsrfBlockedError';
    this.code = code;
    this.targetUrl = targetUrl;
  }
}

export class ResponseTooLargeError extends Error {
  constructor(limitBytes: number) {
    super(`Remote response exceeded maximum allowed size of ${limitBytes} bytes.`);
    this.name = 'ResponseTooLargeError';
  }
}

export interface PinnedCookieInput {
  name: string;
  value: string;
  url?: string;
  domain?: string;
  path?: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: 'Strict' | 'Lax' | 'None';
}

export interface PinnedHttpRequestOptions {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: Buffer | null;
  allowLocalhost: boolean;
  blockedLoopbackPorts: number[];
  timeoutMs?: number;
  maxRedirects?: number;
  maxResponseBytes?: number;
  signal?: AbortSignal;
  dnsLookup?: UrlValidationOptions['dnsLookup'];
  onAuditEvent?: (
    eventType: string,
    severity: 'info' | 'warn' | 'blocked' | 'critical',
    detail: string,
    targetUrl?: string,
  ) => void;
  getCookies?: (targetUrl: string) => Promise<string | undefined>;
  setCookies?: (targetUrl: string, cookies: PinnedCookieInput[]) => Promise<void>;
}

export interface PinnedHttpResponse {
  finalUrl: string;
  status: number;
  headers: Record<string, string>;
  body: Buffer;
  method: string;
  redirected: boolean;
}

export function createPinnedLookup(
  expectedHost: string,
  records: ReadonlyArray<ResolvedIpRecord>,
): net.LookupFunction {
  const normalizedExpected = expectedHost.toLowerCase().replace(/\.+$/, '').replace(/^\[|\]$/g, '');

  return (hostname, options, callback) => {
    const normalized = hostname.toLowerCase().replace(/\.+$/, '').replace(/^\[|\]$/g, '');
    if (normalized !== normalizedExpected || records.length === 0) {
      const err: NodeJS.ErrnoException = new Error(`Blocked unexpected DNS lookup for "${hostname}"`);
      err.code = 'ENOTFOUND';
      callback(err, '', 4);
      return;
    }

    const reqFamily = options.family === 4 || options.family === 6 ? options.family : 0;
    const filtered = reqFamily !== 0 ? records.filter((r) => r.family === reqFamily) : [...records];
    const chosen = filtered.length > 0 ? filtered : [...records];

    if (options.all) {
      const addresses: dns.LookupAddress[] = chosen.map((r) => ({
        address: r.address,
        family: r.family,
      }));
      callback(null, addresses);
      return;
    }

    const first = chosen[0];
    if (!first) {
      const err: NodeJS.ErrnoException = new Error(`No pinned IP records available for "${hostname}"`);
      err.code = 'ENOTFOUND';
      callback(err, '', 4);
      return;
    }

    callback(null, first.address, first.family);
  };
}

export function parseSetCookieForUrl(rawHeader: string, currentUrl: URL): PinnedCookieInput | null {
  const parts = rawHeader.split(';').map((p) => p.trim()).filter(Boolean);
  const nameVal = parts[0];
  if (!nameVal) return null;
  const eqIdx = nameVal.indexOf('=');
  if (eqIdx <= 0) return null;

  const name = nameVal.slice(0, eqIdx).trim();
  const value = nameVal.slice(eqIdx + 1).trim();
  if (!name) return null;

  const cookie: PinnedCookieInput = { name, value };
  let domainAttr: string | undefined;
  let pathAttr: string | undefined;
  let maxAgeSec: number | undefined;
  let expiresSec: number | undefined;

  for (let i = 1; i < parts.length; i += 1) {
    const attr = parts[i];
    if (!attr) continue;
    const attrEq = attr.indexOf('=');
    const key = (attrEq === -1 ? attr : attr.slice(0, attrEq)).trim().toLowerCase();
    const val = attrEq === -1 ? '' : attr.slice(attrEq + 1).trim();

    if (key === 'httponly') {
      cookie.httpOnly = true;
    } else if (key === 'secure') {
      cookie.secure = true;
    } else if (key === 'domain' && val) {
      domainAttr = val.toLowerCase();
    } else if (key === 'path' && val.startsWith('/')) {
      pathAttr = val;
    } else if (key === 'max-age') {
      const parsed = Number(val);
      if (Number.isFinite(parsed)) {
        maxAgeSec = parsed;
      }
    } else if (key === 'expires' && val) {
      const ms = Date.parse(val);
      if (Number.isFinite(ms)) {
        expiresSec = Math.floor(ms / 1000);
      }
    } else if (key === 'samesite') {
      const lower = val.toLowerCase();
      if (lower === 'strict') cookie.sameSite = 'Strict';
      else if (lower === 'lax') cookie.sameSite = 'Lax';
      else if (lower === 'none') cookie.sameSite = 'None';
    }
  }

  if (maxAgeSec !== undefined) {
    cookie.expires = Math.floor(Date.now() / 1000) + maxAgeSec;
  } else if (expiresSec !== undefined) {
    cookie.expires = expiresSec;
  }

  const host = currentUrl.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (domainAttr) {
    const bareDomain = domainAttr.replace(/^\./, '');
    if (host !== bareDomain && !host.endsWith(`.${bareDomain}`)) {
      return null;
    }
    cookie.domain = domainAttr;
    cookie.path = pathAttr ?? '/';
  } else {
    cookie.url = `${currentUrl.origin}${pathAttr ?? '/'}`;
  }

  return cookie;
}

function normalizeRequestHeaders(
  rawHeaders: Record<string, string> | undefined,
): Record<string, string> {
  const result: Record<string, string> = {};
  if (rawHeaders) {
    for (const [k, v] of Object.entries(rawHeaders)) {
      const lower = k.toLowerCase();
      if (STRIPPED_REQUEST_HEADERS.has(lower)) continue;
      if (typeof v === 'string') {
        result[lower] = v;
      }
    }
  }
  result['accept-encoding'] = 'gzip, deflate, br';
  return result;
}

function flattenResponseHeaders(rawHeaders: http.IncomingHttpHeaders): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(rawHeaders)) {
    const lower = k.toLowerCase();
    if (STRIPPED_RESPONSE_HEADERS.has(lower) || v === undefined) continue;
    if (Array.isArray(v)) {
      out[lower] = lower === 'set-cookie' ? v.join('\n') : v.join(', ');
    } else {
      out[lower] = v;
    }
  }
  return out;
}

function toAbortError(signal: AbortSignal): Error {
  if (signal.reason instanceof Error) {
    return signal.reason;
  }
  const err = new Error('Upstream request was aborted.');
  err.name = 'AbortError';
  return err;
}

async function readAndDecompressBody(
  res: http.IncomingMessage,
  contentEncoding: string | undefined,
  maxBytes: number,
  signal?: AbortSignal,
): Promise<Buffer> {
  if (signal?.aborted) {
    res.destroy();
    throw toAbortError(signal);
  }

  const rawChunks: Buffer[] = [];
  let compressedBytes = 0;

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
    };
    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      res.destroy();
      reject(err);
    };
    const onAbort = () => {
      if (signal) {
        fail(toAbortError(signal));
      }
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    res.on('data', (chunk: Buffer | string) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      compressedBytes += buf.byteLength;
      if (compressedBytes > maxBytes) {
        fail(new ResponseTooLargeError(maxBytes));
        return;
      }
      rawChunks.push(buf);
    });
    res.on('end', () => {
      if (!settled) {
        settled = true;
        cleanup();
        resolve();
      }
    });
    res.on('error', (err) => {
      fail(err);
    });
  });

  if (signal?.aborted) {
    throw toAbortError(signal);
  }

  const rawBuffer = Buffer.concat(rawChunks);
  if (rawBuffer.byteLength === 0) return rawBuffer;

  const encoding = (contentEncoding ?? '').split(',')[0]?.trim().toLowerCase() ?? '';
  if (!encoding || encoding === 'identity') {
    return rawBuffer;
  }

  let stream: zlib.Gunzip | zlib.Inflate | zlib.BrotliDecompress;
  if (encoding === 'gzip' || encoding === 'x-gzip') {
    stream = zlib.createGunzip({ maxOutputLength: maxBytes });
  } else if (encoding === 'deflate') {
    stream = zlib.createInflate({ maxOutputLength: maxBytes });
  } else if (encoding === 'br') {
    stream = zlib.createBrotliDecompress({ maxOutputLength: maxBytes });
  } else {
    return rawBuffer;
  }

  return new Promise<Buffer>((resolve, reject) => {
    const outChunks: Buffer[] = [];
    let outBytes = 0;
    let settled = false;

    const cleanup = () => {
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
    };
    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      stream.destroy();
      reject(err);
    };
    const onAbort = () => {
      if (signal) {
        fail(toAbortError(signal));
      }
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    stream.on('data', (chunk: Buffer) => {
      outBytes += chunk.byteLength;
      if (outBytes > maxBytes) {
        fail(new ResponseTooLargeError(maxBytes));
        return;
      }
      outChunks.push(chunk);
    });
    stream.on('end', () => {
      if (!settled) {
        settled = true;
        cleanup();
        resolve(Buffer.concat(outChunks));
      }
    });
    stream.on('error', (err) => {
      fail(err);
    });

    stream.end(rawBuffer);
  });
}

async function performSingleHop(options: {
  url: URL;
  method: string;
  headers: Record<string, string>;
  body: Buffer | null;
  lookup: net.LookupFunction;
  isLoopback: boolean;
  timeoutMs: number;
  signal?: AbortSignal;
}): Promise<http.IncomingMessage> {
  if (options.signal?.aborted) {
    throw toAbortError(options.signal);
  }

  const isHttps = options.url.protocol === 'https:';
  const unbracketedHost = options.url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const servername = net.isIP(unbracketedHost) === 0 ? unbracketedHost : undefined;

  const outgoingHeaders: Record<string, string> = { ...options.headers };
  if (options.body && options.body.byteLength > 0) {
    outgoingHeaders['content-length'] = String(options.body.byteLength);
  }

  return new Promise<http.IncomingMessage>((resolve, reject) => {
    let settled = false;
    let reqRef: http.ClientRequest | null = null;

    const cleanup = () => {
      if (options.signal) {
        options.signal.removeEventListener('abort', onAbort);
      }
    };
    const onDone = (err: Error | null, res?: http.IncomingMessage) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (err) reject(err);
      else if (res) resolve(res);
    };
    const onAbort = () => {
      if (!options.signal) return;
      const abortErr = toAbortError(options.signal);
      if (reqRef) {
        reqRef.destroy(abortErr);
      }
      onDone(abortErr);
    };

    if (options.signal) {
      options.signal.addEventListener('abort', onAbort, { once: true });
    }

    const req = isHttps
      ? https.request(
          options.url,
          {
            method: options.method,
            headers: outgoingHeaders,
            agent: false,
            lookup: options.lookup,
            servername,
            rejectUnauthorized: !options.isLoopback,
            timeout: options.timeoutMs,
          },
          (res) => onDone(null, res),
        )
      : http.request(
          options.url,
          {
            method: options.method,
            headers: outgoingHeaders,
            agent: false,
            lookup: options.lookup,
            timeout: options.timeoutMs,
          },
          (res) => onDone(null, res),
        );

    reqRef = req;

    req.on('timeout', () => {
      const err = new Error(`Upstream request timed out after ${options.timeoutMs}ms`);
      req.destroy(err);
    });

    req.on('error', (err) => {
      onDone(err);
    });

    if (options.body && options.body.byteLength > 0) {
      req.write(options.body);
    }
    req.end();
  });
}

export async function executePinnedHttpRequest(
  options: PinnedHttpRequestOptions,
): Promise<PinnedHttpResponse> {
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const maxResponseBytes = options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  const totalTimeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  const deadline = Date.now() + totalTimeoutMs;

  let currentUrl = new URL(options.url);
  let currentMethod = (options.method ?? 'GET').toUpperCase();
  const currentHeaders = normalizeRequestHeaders(options.headers);
  let currentBody: Buffer | null = options.body ?? null;
  let redirected = false;

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    if (options.signal?.aborted) {
      throw toAbortError(options.signal);
    }

    const check = await validateTargetUrl(currentUrl.toString(), {
      allowLocalhost: options.allowLocalhost,
      blockedLoopbackPorts: options.blockedLoopbackPorts,
      dnsLookup: options.dnsLookup,
    });

    if (!check.ok) {
      const eventType = hop === 0 ? 'SUBREQUEST_SSRF_BLOCKED' : 'REDIRECT_SSRF_BLOCKED';
      options.onAuditEvent?.(eventType, 'blocked', `${check.code}: ${check.reason}`, currentUrl.toString());
      throw new SsrfBlockedError(check.code, check.reason, currentUrl.toString());
    }

    currentUrl = check.url;
    const remainingMs = Math.max(1000, deadline - Date.now());

    if (options.getCookies && (hop > 0 || !currentHeaders['cookie'])) {
      const cookieVal = await options.getCookies(currentUrl.toString()).catch(() => undefined);
      if (cookieVal) {
        currentHeaders['cookie'] = cookieVal;
      } else if (hop > 0) {
        delete currentHeaders['cookie'];
      }
    }

    const unbracketedHost = currentUrl.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    const pinnedLookup = createPinnedLookup(unbracketedHost, check.resolvedRecords);

    const res = await performSingleHop({
      url: currentUrl,
      method: currentMethod,
      headers: currentHeaders,
      body: currentBody,
      lookup: pinnedLookup,
      isLoopback: check.isLoopback,
      timeoutMs: remainingMs,
      signal: options.signal,
    });

    const status = res.statusCode ?? 200;
    const rawSetCookie = res.headers['set-cookie'];
    if (options.setCookies && rawSetCookie && rawSetCookie.length > 0) {
      const parsedCookies = rawSetCookie
        .map((line) => parseSetCookieForUrl(line, currentUrl))
        .filter((c): c is PinnedCookieInput => c !== null);
      if (parsedCookies.length > 0) {
        await options.setCookies(currentUrl.toString(), parsedCookies).catch(() => undefined);
      }
    }

    const locationRaw = res.headers['location'];
    const locationHeader = Array.isArray(locationRaw) ? locationRaw[0] : locationRaw;

    if (REDIRECT_STATUS_CODES.has(status) && typeof locationHeader === 'string' && locationHeader.trim().length > 0) {
      res.resume();
      res.destroy();

      if (hop === maxRedirects) {
        options.onAuditEvent?.(
          'REDIRECT_LIMIT_EXCEEDED',
          'blocked',
          `Blocked request exceeding ${maxRedirects} redirect hops.`,
          currentUrl.toString(),
        );
        throw new SsrfBlockedError(
          'REDIRECT_LIMIT_EXCEEDED',
          `Redirect chain exceeded maximum of ${maxRedirects} hops.`,
          currentUrl.toString(),
        );
      }

      let nextUrl: URL;
      try {
        nextUrl = new URL(locationHeader.trim(), currentUrl);
      } catch {
        options.onAuditEvent?.(
          'REDIRECT_SSRF_BLOCKED',
          'blocked',
          `Invalid redirect Location header: "${locationHeader}"`,
          currentUrl.toString(),
        );
        throw new SsrfBlockedError('INVALID_URL', 'Malformed redirect Location URL.', locationHeader);
      }

      // RFC 9110 method/body/header transitions
      if (
        ((status === 301 || status === 302) && currentMethod === 'POST') ||
        (status === 303 && currentMethod !== 'GET' && currentMethod !== 'HEAD')
      ) {
        currentMethod = 'GET';
        currentBody = null;
        for (const h of STRIPPED_BODY_HEADERS) {
          delete currentHeaders[h];
        }
      }

      // Strip sensitive headers across origins
      if (nextUrl.origin !== currentUrl.origin) {
        delete currentHeaders['authorization'];
        delete currentHeaders['proxy-authorization'];
        delete currentHeaders['cookie'];
      }

      currentUrl = nextUrl;
      redirected = true;
      continue;
    }

    const skipBody = currentMethod === 'HEAD' || status === 204 || status === 304;
    if (skipBody) {
      res.resume();
      res.destroy();
      return {
        finalUrl: currentUrl.toString(),
        status,
        headers: flattenResponseHeaders(res.headers),
        body: Buffer.alloc(0),
        method: currentMethod,
        redirected,
      };
    }

    const contentEncoding = Array.isArray(res.headers['content-encoding'])
      ? res.headers['content-encoding'][0]
      : res.headers['content-encoding'];

    const body = await readAndDecompressBody(res, contentEncoding, maxResponseBytes, options.signal);

    return {
      finalUrl: currentUrl.toString(),
      status,
      headers: flattenResponseHeaders(res.headers),
      body,
      method: currentMethod,
      redirected,
    };
  }

  throw new SsrfBlockedError(
    'REDIRECT_LIMIT_EXCEEDED',
    `Redirect chain exceeded maximum of ${maxRedirects} hops.`,
    currentUrl.toString(),
  );
}
