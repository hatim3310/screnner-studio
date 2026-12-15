import dns from 'node:dns/promises';
import net from 'node:net';

export type IpClass = 'public' | 'loopback' | 'private' | 'metadata' | 'reserved';

export interface UrlValidationOptions {
  allowLocalhost: boolean;
  blockedLoopbackPorts: number[];
  dnsLookup?: (hostname: string) => Promise<Array<{ address: string; family: number }>>;
}

export interface ResolvedIpRecord {
  address: string;
  family: 4 | 6;
}

export interface UrlValidationResult {
  ok: true;
  url: URL;
  normalizedUrl: string;
  resolvedIps: string[];
  resolvedRecords: ResolvedIpRecord[];
  isLoopback: boolean;
}

export interface UrlValidationError {
  ok: false;
  code:
    | 'INVALID_URL'
    | 'UNSUPPORTED_PROTOCOL'
    | 'CREDENTIALS_FORBIDDEN'
    | 'BLOCKED_HOSTNAME'
    | 'DNS_RESOLUTION_FAILED'
    | 'SSRF_METADATA_BLOCKED'
    | 'SSRF_PRIVATE_IP_BLOCKED'
    | 'SSRF_RESERVED_IP_BLOCKED'
    | 'SSRF_MIXED_IP_BLOCKED'
    | 'LOCALHOST_NOT_ENABLED'
    | 'SELF_PORT_BLOCKED';
  reason: string;
}

const BLOCKED_HOSTNAMES = new Set([
  'metadata.google.internal',
  'metadata.goog',
  'metadata.azure.internal',
  'instance-data',
  'instance-data.ec2.internal',
  '169.254.169.254.nip.io',
]);

const TRACKER_DOMAINS = [
  'doubleclick.net',
  'google-analytics.com',
  'googletagmanager.com',
  'googlesyndication.com',
  'facebook.net',
  'connect.facebook.net',
  'hotjar.com',
  'clarity.ms',
  'mixpanel.com',
  'segment.io',
  'fullstory.com',
  'sentry.io',
  'ads-twitter.com',
  'analytics.tiktok.com',
  'bat.bing.com',
];

function parseIpv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    value = (value << 8) | n;
  }
  return value >>> 0;
}

function inIpv4Cidr(ipInt: number, baseIp: string, prefixLen: number): boolean {
  const baseInt = parseIpv4ToInt(baseIp);
  if (baseInt === null) return false;
  const mask = prefixLen === 0 ? 0 : (~0 << (32 - prefixLen)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

function expandIpv6(rawIp: string): number[] | null {
  const ip = rawIp.toLowerCase().split('%')[0] ?? '';
  if (!ip) return null;

  // Handle IPv4-embedded IPv6 suffix (e.g. ::ffff:127.0.0.1)
  let normalized = ip;
  const lastColon = ip.lastIndexOf(':');
  const tail = ip.slice(lastColon + 1);
  if (tail.includes('.')) {
    const v4Int = parseIpv4ToInt(tail);
    if (v4Int === null) return null;
    const hi = ((v4Int >>> 16) & 0xffff).toString(16);
    const lo = (v4Int & 0xffff).toString(16);
    normalized = `${ip.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const sides = normalized.split('::');
  if (sides.length > 2) return null;

  const left = sides[0] ? sides[0].split(':').filter(Boolean) : [];
  const right = sides.length === 2 && sides[1] ? sides[1].split(':').filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);

  if (sides.length === 1 && missing !== 0) return null;
  if (sides.length === 2 && missing < 0) return null;

  const fullGroups = [...left, ...Array<string>(Math.max(0, missing)).fill('0'), ...right];
  if (fullGroups.length !== 8) return null;

  const result: number[] = [];
  for (const g of fullGroups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    result.push(parseInt(g, 16));
  }
  return result;
}

function ipv4FromGroups(hi: number, lo: number): string {
  const a = (hi >>> 8) & 0xff;
  const b = hi & 0xff;
  const c = (lo >>> 8) & 0xff;
  const d = lo & 0xff;
  return `${a}.${b}.${c}.${d}`;
}

export function classifyIp(rawIp: string): IpClass {
  const ip = rawIp.trim().replace(/^\[|\]$/g, '');
  const version = net.isIP(ip);

  if (version === 4) {
    const n = parseIpv4ToInt(ip);
    if (n === null) return 'reserved';

    if (inIpv4Cidr(n, '127.0.0.0', 8)) return 'loopback';
    if (inIpv4Cidr(n, '169.254.0.0', 16)) return 'metadata';
    if (ip === '100.100.100.200') return 'metadata';
    if (
      inIpv4Cidr(n, '10.0.0.0', 8) ||
      inIpv4Cidr(n, '172.16.0.0', 12) ||
      inIpv4Cidr(n, '192.168.0.0', 16) ||
      inIpv4Cidr(n, '100.64.0.0', 10)
    ) {
      return 'private';
    }
    if (
      inIpv4Cidr(n, '0.0.0.0', 8) ||
      inIpv4Cidr(n, '192.0.0.0', 24) ||
      inIpv4Cidr(n, '192.0.2.0', 24) ||
      inIpv4Cidr(n, '198.18.0.0', 15) ||
      inIpv4Cidr(n, '198.51.100.0', 24) ||
      inIpv4Cidr(n, '203.0.113.0', 24) ||
      inIpv4Cidr(n, '224.0.0.0', 4) ||
      inIpv4Cidr(n, '240.0.0.0', 4)
    ) {
      return 'reserved';
    }
    return 'public';
  }

  if (version === 6) {
    const groups = expandIpv6(ip);
    if (!groups) return 'reserved';

    const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0] = groups;

    // 1. Unspecified ::
    if (groups.every((g) => g === 0)) return 'reserved';

    // 2. Loopback ::1
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 && g6 === 0 && g7 === 1) {
      return 'loopback';
    }

    // 3. IPv4-mapped IPv6 ::ffff:0:0/96 (::ffff:a.b.c.d)
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
      return classifyIp(ipv4FromGroups(g6, g7));
    }

    // 4. IPv4-compatible IPv6 ::/96 (deprecated RFC 4291, excluding :: and ::1)
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
      const v4Class = classifyIp(ipv4FromGroups(g6, g7));
      return v4Class !== 'public' ? v4Class : 'reserved';
    }

    // 5. IPv4-translated SIIT ::ffff:0:0:0/96 (RFC 2765)
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0xffff && g5 === 0) {
      const v4Class = classifyIp(ipv4FromGroups(g6, g7));
      return v4Class !== 'public' ? v4Class : 'reserved';
    }

    // 6. NAT64 Well-Known Prefix 64:ff9b::/96 (RFC 6052)
    if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
      const v4Class = classifyIp(ipv4FromGroups(g6, g7));
      return v4Class === 'metadata' || v4Class === 'private' ? v4Class : 'reserved';
    }

    // 7. NAT64 Local-Use Prefix 64:ff9b:1::/48 (RFC 8215)
    if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0x0001) {
      return 'private';
    }

    // 7b. Residual 0000::/8 IETF reserved block (after ::, ::1, ::ffff:0:0/96, ::/96, ::ffff:0:0:0/96, 64:ff9b::/96, 64:ff9b:1::/48)
    if ((g0 & 0xff00) === 0x0000) {
      return 'reserved';
    }

    // 8. Discard-Only 100::/64 (RFC 6666)
    if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) {
      return 'reserved';
    }

    // 9. Teredo 2001::/32 (RFC 4380)
    if (g0 === 0x2001 && g1 === 0x0000) {
      return 'reserved';
    }

    // 10. Documentation 2001:db8::/32
    if (g0 === 0x2001 && g1 === 0x0db8) return 'reserved';

    // 11. 6to4 2002::/16 (RFC 3056 — embedded IPv4 in g1:g2)
    if (g0 === 0x2002) {
      const v4Class = classifyIp(ipv4FromGroups(g1, g2));
      return v4Class === 'metadata' || v4Class === 'private' ? v4Class : 'reserved';
    }

    // 12. AWS IPv6 IMDS fd00:ec2::254
    if (g0 === 0xfd00 && g1 === 0x0ec2 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 && g6 === 0 && g7 === 0x0254) {
      return 'metadata';
    }

    // 13. Link-local fe80::/10
    if ((g0 & 0xffc0) === 0xfe80) return 'metadata';

    // 14. Deprecated site-local fec0::/10 (RFC 3879)
    if ((g0 & 0xffc0) === 0xfec0) return 'reserved';

    // 15. Unique local fc00::/7
    if ((g0 & 0xfe00) === 0xfc00) return 'private';

    // 16. Multicast ff00::/8
    if ((g0 & 0xff00) === 0xff00) return 'reserved';

    return 'public';
  }

  return 'reserved';
}

function getEffectivePort(url: URL): number {
  if (url.port) return Number(url.port);
  return url.protocol === 'https:' ? 443 : 80;
}

export async function validateTargetUrl(
  rawInput: string,
  options: UrlValidationOptions,
): Promise<UrlValidationResult | UrlValidationError> {
  const trimmed = rawInput.trim();
  if (!trimmed || trimmed.length > 2048 || /[\r\n\t\0]/.test(trimmed)) {
    return { ok: false, code: 'INVALID_URL', reason: 'URL is empty, too long, or contains forbidden control characters.' };
  }

  let parsed: URL;
  try {
    let candidate = trimmed;
    if (/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(\/|$)/i.test(trimmed)) {
      candidate = `http://${trimmed}`;
    } else if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
      candidate = `https://${trimmed}`;
    }
    parsed = new URL(candidate);
  } catch {
    return { ok: false, code: 'INVALID_URL', reason: 'Malformed URL syntax.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      ok: false,
      code: 'UNSUPPORTED_PROTOCOL',
      reason: `Protocol "${parsed.protocol}" is forbidden. Only HTTP and HTTPS are allowed.`,
    };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      code: 'CREDENTIALS_FORBIDDEN',
      reason: 'Embedded credentials in URLs are strictly forbidden.',
    };
  }

  const rawHostname = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  const unbracketedHost = rawHostname.replace(/^\[|\]$/g, '');
  if (!unbracketedHost) {
    return { ok: false, code: 'INVALID_URL', reason: 'Missing target hostname.' };
  }

  if (BLOCKED_HOSTNAMES.has(unbracketedHost) || unbracketedHost.endsWith('.internal')) {
    return {
      ok: false,
      code: 'BLOCKED_HOSTNAME',
      reason: `Hostname "${unbracketedHost}" is blocked by internal metadata policy.`,
    };
  }

  const port = getEffectivePort(parsed);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { ok: false, code: 'INVALID_URL', reason: 'Invalid port number.' };
  }

  let resolvedRecords: ResolvedIpRecord[];
  const ipVersion = net.isIP(unbracketedHost);
  if (ipVersion !== 0) {
    resolvedRecords = [{ address: unbracketedHost, family: ipVersion === 6 ? 6 : 4 }];
  } else {
    try {
      const lookupFn = options.dnsLookup ?? ((host: string) => dns.lookup(host, { all: true, verbatim: true }));
      const records = await lookupFn(unbracketedHost);
      resolvedRecords = records.map((r) => ({
        address: r.address,
        family: r.family === 6 || net.isIP(r.address) === 6 ? 6 : 4,
      }));
      if (resolvedRecords.length === 0) {
        return { ok: false, code: 'DNS_RESOLUTION_FAILED', reason: `No DNS records returned for "${unbracketedHost}".` };
      }
    } catch {
      return { ok: false, code: 'DNS_RESOLUTION_FAILED', reason: `Unable to resolve hostname "${unbracketedHost}".` };
    }
  }

  const addresses = resolvedRecords.map((r) => r.address);
  let hasLoopback = false;
  let hasPublic = false;

  for (const addr of addresses) {
    const ipClass = classifyIp(addr);
    if (ipClass === 'metadata') {
      return {
        ok: false,
        code: 'SSRF_METADATA_BLOCKED',
        reason: `Blocked cloud metadata or link-local IP address (${addr}).`,
      };
    }
    if (ipClass === 'private') {
      return {
        ok: false,
        code: 'SSRF_PRIVATE_IP_BLOCKED',
        reason: `Blocked private LAN IP address (${addr}). Only public sites or explicit localhost are permitted.`,
      };
    }
    if (ipClass === 'reserved') {
      return {
        ok: false,
        code: 'SSRF_RESERVED_IP_BLOCKED',
        reason: `Blocked reserved/non-routable IP address (${addr}).`,
      };
    }
    if (ipClass === 'loopback') {
      hasLoopback = true;
    } else if (ipClass === 'public') {
      hasPublic = true;
    }
  }

  if (hasLoopback && hasPublic) {
    return {
      ok: false,
      code: 'SSRF_MIXED_IP_BLOCKED',
      reason: 'Blocked mixed DNS resolution containing both loopback and public IP addresses.',
    };
  }

  const allLoopback = hasLoopback && !hasPublic;

  if (allLoopback) {
    if (!options.allowLocalhost) {
      return {
        ok: false,
        code: 'LOCALHOST_NOT_ENABLED',
        reason: 'Localhost targets are blocked by default. Enable "Localhost Mode" explicitly to capture local dev servers.',
      };
    }
    if (options.blockedLoopbackPorts.includes(port)) {
      return {
        ok: false,
        code: 'SELF_PORT_BLOCKED',
        reason: `Port ${port} belongs to SCRENNER itself and is blocked to prevent recursive self-capture loops.`,
      };
    }
  }

  return {
    ok: true,
    url: parsed,
    normalizedUrl: parsed.toString(),
    resolvedIps: addresses,
    resolvedRecords,
    isLoopback: allLoopback,
  };
}

export function isTrackerUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    return TRACKER_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
  } catch {
    return false;
  }
}
