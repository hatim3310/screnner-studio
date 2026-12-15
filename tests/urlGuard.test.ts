import { describe, expect, it } from 'vitest';
import { classifyIp, validateTargetUrl } from '../server/security/urlGuard.js';

describe('IP Classification & SSRF Firewall', () => {
  it('classifies public, loopback, private, metadata, and IPv4-mapped IPv6 addresses accurately', () => {
    expect(classifyIp('93.184.216.34')).toBe('public');
    expect(classifyIp('2606:2800:220:1:248:1893:25c8:1946')).toBe('public');

    expect(classifyIp('127.0.0.1')).toBe('loopback');
    expect(classifyIp('127.255.0.1')).toBe('loopback');
    expect(classifyIp('::1')).toBe('loopback');
    expect(classifyIp('::ffff:127.0.0.1')).toBe('loopback');

    expect(classifyIp('10.0.0.1')).toBe('private');
    expect(classifyIp('172.16.0.5')).toBe('private');
    expect(classifyIp('192.168.1.42')).toBe('private');
    expect(classifyIp('100.64.0.1')).toBe('private');
    expect(classifyIp('fc00::1')).toBe('private');
    expect(classifyIp('::ffff:192.168.1.10')).toBe('private');

    expect(classifyIp('169.254.169.254')).toBe('metadata');
    expect(classifyIp('100.100.100.200')).toBe('metadata');
    expect(classifyIp('fe80::1')).toBe('metadata');
    expect(classifyIp('fd00:ec2::254')).toBe('metadata');
    expect(classifyIp('::ffff:169.254.169.254')).toBe('metadata');

    expect(classifyIp('0.0.0.0')).toBe('reserved');
    expect(classifyIp('224.0.0.1')).toBe('reserved');
    expect(classifyIp('::')).toBe('reserved');

    // IPv4-compatible IPv6 (::/96)
    expect(classifyIp('::127.0.0.1')).toBe('loopback');
    expect(classifyIp('::169.254.169.254')).toBe('metadata');
    expect(classifyIp('::10.0.0.1')).toBe('private');
    expect(classifyIp('::8.8.8.8')).toBe('reserved');

    // IPv4-translated SIIT (::ffff:0:0:0/96)
    expect(classifyIp('::ffff:0:127.0.0.1')).toBe('loopback');
    expect(classifyIp('::ffff:0:169.254.169.254')).toBe('metadata');
    expect(classifyIp('::ffff:0:8.8.8.8')).toBe('reserved');

    // NAT64 (64:ff9b::/96 and 64:ff9b:1::/48)
    expect(classifyIp('64:ff9b::169.254.169.254')).toBe('metadata');
    expect(classifyIp('64:ff9b::10.0.0.1')).toBe('private');
    expect(classifyIp('64:ff9b::127.0.0.1')).toBe('reserved');
    expect(classifyIp('64:ff9b::8.8.8.8')).toBe('reserved');
    expect(classifyIp('64:ff9b:1::1')).toBe('private');
    expect(classifyIp('64:ff9b:1::127.0.0.1')).toBe('private');

    // Discard-only, Teredo, Documentation, 6to4, Site-local
    expect(classifyIp('100::1')).toBe('reserved');
    expect(classifyIp('2001::1')).toBe('reserved');
    expect(classifyIp('2001:db8::1')).toBe('reserved');
    expect(classifyIp('2002:a9fe:a9fe::')).toBe('metadata');
    expect(classifyIp('2002:7f00:0001::')).toBe('reserved');
    expect(classifyIp('2002:0a00:0001::')).toBe('private');
    expect(classifyIp('2002:0808:0808::')).toBe('reserved');
    expect(classifyIp('fec0::1')).toBe('reserved');

    // Zone IDs & genuine public IPv6
    expect(classifyIp('fe80::1%eth0')).toBe('metadata');
    expect(classifyIp('2001:4860:4860::8888')).toBe('public');

    // Residual 0000::/8 reserved block (must not shadow NAT64 64:ff9b::/96 or 64:ff9b:1::/48)
    expect(classifyIp('0:0:0:ffff::1')).toBe('reserved');
    expect(classifyIp('00ab::1')).toBe('reserved');
    expect(classifyIp('0001::1')).toBe('reserved');
    expect(classifyIp('00ff:ffff::1')).toBe('reserved');
    expect(classifyIp('64:ff9b:2::1')).toBe('reserved');
  });

  it('blocks forbidden schemes and embedded credentials immediately with exact error codes', async () => {
    const forbiddenSchemes = [
      'file:///C:/Windows/win.ini',
      'javascript:alert(1)',
      'ftp://example.com/file.png',
      'data:text/html,<h1>x</h1>',
    ];

    for (const url of forbiddenSchemes) {
      const res = await validateTargetUrl(url, {
        allowLocalhost: true,
        blockedLoopbackPorts: [4177],
      });
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.code).toBe('UNSUPPORTED_PROTOCOL');
    }

    const withCreds = await validateTargetUrl('https://admin:secret@example.com/', {
      allowLocalhost: true,
      blockedLoopbackPorts: [4177],
    });
    expect(withCreds.ok).toBe(false);
    if (!withCreds.ok) expect(withCreds.code).toBe('CREDENTIALS_FORBIDDEN');
  });

  it('blocks cloud metadata hostnames and DNS rebinding to internal IPs', async () => {
    const metaHost = await validateTargetUrl('http://metadata.google.internal/computeMetadata/v1/', {
      allowLocalhost: true,
      blockedLoopbackPorts: [4177],
    });
    expect(metaHost.ok).toBe(false);
    if (!metaHost.ok) expect(metaHost.code).toBe('BLOCKED_HOSTNAME');

    const dnsRebindToMeta = await validateTargetUrl('https://evil-rebind.test/', {
      allowLocalhost: true,
      blockedLoopbackPorts: [4177],
      dnsLookup: async () => [{ address: '169.254.169.254', family: 4 }],
    });
    expect(dnsRebindToMeta.ok).toBe(false);
    if (!dnsRebindToMeta.ok) expect(dnsRebindToMeta.code).toBe('SSRF_METADATA_BLOCKED');

    const dnsRebindToLan = await validateTargetUrl('https://lan-probe.test/', {
      allowLocalhost: true,
      blockedLoopbackPorts: [4177],
      dnsLookup: async () => [{ address: '192.168.1.1', family: 4 }],
    });
    expect(dnsRebindToLan.ok).toBe(false);
    if (!dnsRebindToLan.ok) expect(dnsRebindToLan.code).toBe('SSRF_PRIVATE_IP_BLOCKED');
  });

  it('enforces explicit opt-in for localhost and permanently blocks SCRENNER own port', async () => {
    const blockedByDefault = await validateTargetUrl('http://127.0.0.1:3000', {
      allowLocalhost: false,
      blockedLoopbackPorts: [4177],
    });
    expect(blockedByDefault.ok).toBe(false);
    if (!blockedByDefault.ok) expect(blockedByDefault.code).toBe('LOCALHOST_NOT_ENABLED');

    const allowedWhenOptIn = await validateTargetUrl('http://127.0.0.1:3000/dashboard', {
      allowLocalhost: true,
      blockedLoopbackPorts: [4177],
    });
    expect(allowedWhenOptIn.ok).toBe(true);
    if (allowedWhenOptIn.ok) {
      expect(allowedWhenOptIn.isLoopback).toBe(true);
    }

    const selfPortBlocked = await validateTargetUrl('http://127.0.0.1:4177/', {
      allowLocalhost: true,
      blockedLoopbackPorts: [4177],
    });
    expect(selfPortBlocked.ok).toBe(false);
    if (!selfPortBlocked.ok) expect(selfPortBlocked.code).toBe('SELF_PORT_BLOCKED');
  });

  it('allows valid public HTTPS websites resolving to public IPs and returns resolvedRecords', async () => {
    const res = await validateTargetUrl('https://example.com', {
      allowLocalhost: false,
      blockedLoopbackPorts: [4177],
      dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.isLoopback).toBe(false);
      expect(res.normalizedUrl).toBe('https://example.com/');
      expect(res.resolvedIps).toEqual(['93.184.216.34']);
      expect(res.resolvedRecords).toEqual([{ address: '93.184.216.34', family: 4 }]);
    }
  });

  it('blocks IPv6 transition URLs and malformed zone-ID URLs via validateTargetUrl', async () => {
    const compat = await validateTargetUrl('http://[::169.254.169.254]/latest/meta-data/', {
      allowLocalhost: true,
      blockedLoopbackPorts: [4177],
    });
    expect(compat.ok).toBe(false);
    if (!compat.ok) expect(compat.code).toBe('SSRF_METADATA_BLOCKED');

    const nat64 = await validateTargetUrl('http://[64:ff9b::10.0.0.1]/', {
      allowLocalhost: true,
      blockedLoopbackPorts: [4177],
    });
    expect(nat64.ok).toBe(false);
    if (!nat64.ok) expect(nat64.code).toBe('SSRF_PRIVATE_IP_BLOCKED');

    const nat64Loopback = await validateTargetUrl('http://[64:ff9b::127.0.0.1]/', {
      allowLocalhost: true,
      blockedLoopbackPorts: [4177],
    });
    expect(nat64Loopback.ok).toBe(false);
    if (!nat64Loopback.ok) expect(nat64Loopback.code).toBe('SSRF_RESERVED_IP_BLOCKED');

    const sixToFourLoopback = await validateTargetUrl('http://[2002:7f00:0001::]/', {
      allowLocalhost: true,
      blockedLoopbackPorts: [4177],
    });
    expect(sixToFourLoopback.ok).toBe(false);
    if (!sixToFourLoopback.ok) expect(sixToFourLoopback.code).toBe('SSRF_RESERVED_IP_BLOCKED');

    const zoneIdUrl = await validateTargetUrl('http://[fe80::1%25eth0]/', {
      allowLocalhost: true,
      blockedLoopbackPorts: [4177],
    });
    expect(zoneIdUrl.ok).toBe(false);
  });

  it('requires ALL resolved records to be loopback and blocks mixed loopback+public DNS results', async () => {
    const dualStackLoopback = await validateTargetUrl('http://localhost:3000/', {
      allowLocalhost: true,
      blockedLoopbackPorts: [4177],
      dnsLookup: async () => [
        { address: '127.0.0.1', family: 4 },
        { address: '::1', family: 6 },
      ],
    });
    expect(dualStackLoopback.ok).toBe(true);
    if (dualStackLoopback.ok) {
      expect(dualStackLoopback.isLoopback).toBe(true);
    }

    const mixedLoopbackFirst = await validateTargetUrl('https://mixed-dns.example/', {
      allowLocalhost: true,
      blockedLoopbackPorts: [4177],
      dnsLookup: async () => [
        { address: '127.0.0.1', family: 4 },
        { address: '93.184.216.34', family: 4 },
      ],
    });
    expect(mixedLoopbackFirst.ok).toBe(false);
    if (!mixedLoopbackFirst.ok) {
      expect(mixedLoopbackFirst.code).toBe('SSRF_MIXED_IP_BLOCKED');
    }

    const mixedPublicFirst = await validateTargetUrl('https://mixed-dns-rev.example/', {
      allowLocalhost: true,
      blockedLoopbackPorts: [4177],
      dnsLookup: async () => [
        { address: '93.184.216.34', family: 4 },
        { address: '::1', family: 6 },
      ],
    });
    expect(mixedPublicFirst.ok).toBe(false);
    if (!mixedPublicFirst.ok) {
      expect(mixedPublicFirst.code).toBe('SSRF_MIXED_IP_BLOCKED');
    }

    const mixedLoopbackPrivate = await validateTargetUrl('https://mixed-priv.example/', {
      allowLocalhost: true,
      blockedLoopbackPorts: [4177],
      dnsLookup: async () => [
        { address: '127.0.0.1', family: 4 },
        { address: '10.0.0.1', family: 4 },
      ],
    });
    expect(mixedLoopbackPrivate.ok).toBe(false);
    if (!mixedLoopbackPrivate.ok) {
      expect(mixedLoopbackPrivate.code).toBe('SSRF_PRIVATE_IP_BLOCKED');
    }
  });
});
