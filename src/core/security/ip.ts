import { isIP } from 'node:net';

/**
 * IP ADDRESSES, PARSED RATHER THAN SPLIT.
 *
 * The SSRF guard and the address minimiser both need to know what an address
 * *is*, and the text of an IPv6 address says very little: `2001:db8::1`,
 * `2001:0db8:0:0:0:0:0:1` and `2001:db8:0::1` are one address, and
 * `::ffff:203.0.113.7` is an IPv4 client that reached the server over IPv6.
 * Splitting the text on `:` treats each spelling as a different network — which
 * for the minimiser meant a compressed address was stored whole instead of as
 * its /64, and a client could move to a fresh rate-limit bucket just by writing
 * its own address differently.
 */

/** Expand an IPv6 literal into its eight 16-bit groups, or null when malformed. */
export function ipv6Groups(ip: string): number[] | null {
  let v = ip.toLowerCase();
  // Zone index (`fe80::1%eth0`) names an interface on this machine.
  const zone = v.indexOf('%');
  if (zone !== -1) v = v.slice(0, zone);
  // A dotted IPv4 tail (`::ffff:10.0.0.1`) becomes two hex groups.
  const dotted = /^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/.exec(v);
  if (dotted) {
    const parts = dotted[2]!.split('.').map(Number);
    if (parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    const [a, b, c, d] = parts as [number, number, number, number];
    v = `${dotted[1]}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = v.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - head.length - tail.length;
  if (missing < 0 || (halves.length === 1 && missing !== 0)) return null;
  const groups = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...tail];
  if (groups.length !== 8) return null;
  const out: number[] = [];
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
    out.push(parseInt(group, 16));
  }
  return out;
}

/**
 * The network an address belongs to, written one way whatever the spelling:
 * the /24 of an IPv4 address (`203.0.113`) and the /64 of an IPv6 one
 * (`2001:db8:0:0`). An IPv4-mapped IPv6 address is the IPv4 address it
 * carries. Null for anything that is not an address.
 */
export function networkOf(ip: string): string | null {
  const value = ip.trim();
  const version = isIP(value);
  if (version === 4) return value.split('.').slice(0, 3).join('.');
  if (version !== 6) return null;
  const groups = ipv6Groups(value);
  if (!groups) return null;
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
    const [hi, lo] = [groups[6]!, groups[7]!];
    return `${hi >> 8}.${hi & 0xff}.${lo >> 8}`;
  }
  return groups.slice(0, 4).map((group) => group.toString(16)).join(':');
}

/**
 * The wider network one customer usually holds: the /48 of an IPv6 address
 * (65,536 /64s — what a provider or a free tunnel broker hands out). Null for
 * IPv4, where the /24 is already shared by many, and for anything that is not
 * an address. A limit per /64 alone lets one such customer rotate through
 * networks and never reach it.
 */
export function wideNetworkOf(ip: string): string | null {
  const value = ip.trim();
  if (isIP(value) !== 6) return null;
  const groups = ipv6Groups(value);
  if (!groups) return null;
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) return null;
  return groups.slice(0, 3).map((group) => group.toString(16)).join(':');
}

/**
 * An address as a proxy may write it: bare, `[v6]`, `v4:port` or `[v6]:port`
 * (some platforms add the client's port). Anything else is returned as it is,
 * for the caller's own `isIP` to refuse.
 */
export function withoutPort(value: string): string {
  const bracketed = /^\[([^\]]+)\](?::\d{1,5})?$/.exec(value);
  if (bracketed) return bracketed[1]!;
  const v4 = /^(\d{1,3}(?:\.\d{1,3}){3}):\d{1,5}$/.exec(value);
  return v4 ? v4[1]! : value;
}
