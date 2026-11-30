import { BlockList, isIP } from 'node:net';

export class InvalidCidrError extends Error {}

/** Parses `1.2.3.4`, `10.0.0.0/8`, `2001:db8::/32`. */
export function parseCidr(entry: string): { address: string; prefix: number; family: 'ipv4' | 'ipv6' } {
  const [addr, len, extra] = entry.trim().split('/');
  if (extra !== undefined || !addr) throw new InvalidCidrError(`Invalid CIDR "${entry}"`);
  const v = isIP(addr);
  if (!v) throw new InvalidCidrError(`Invalid IP address in "${entry}"`);
  const max = v === 4 ? 32 : 128;
  const prefix = len === undefined ? max : Number(len);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > max || (len !== undefined && !/^\d+$/.test(len))) throw new InvalidCidrError(`Invalid prefix in "${entry}"`);
  return { address: addr, prefix, family: v === 4 ? 'ipv4' : 'ipv6' };
}

export function normaliseAllowlist(entries: string[]): string[] {
  return entries.map((e) => {
    const p = parseCidr(e);
    return `${p.address}/${p.prefix}`;
  });
}

/** Empty list means "allow all". IPv4-mapped IPv6 addresses (::ffff:1.2.3.4) are matched as IPv4. */
export function isIpAllowed(allowlist: string[], ip: string | undefined): boolean {
  if (allowlist.length === 0) return true;
  if (!ip) return false;
  const bare = ip.replace(/^::ffff:/i, '');
  const v = isIP(bare);
  if (!v) return false;
  const bl = new BlockList();
  for (const e of allowlist) {
    const p = parseCidr(e);
    bl.addSubnet(p.address, p.prefix, p.family);
  }
  return bl.check(bare, v === 4 ? 'ipv4' : 'ipv6');
}
