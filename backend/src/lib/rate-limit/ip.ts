import { isIPv4, isIPv6 } from 'node:net';

/**
 * Key of a client address for IP limits (T-804). IPv4 as it is; an IPv4-mapped IPv6 address
 * (`::ffff:a.b.c.d`) as its IPv4 address; any other IPv6 address as its /64 prefix (Agent 1, condition 2):
 * one connection usually gets a whole /64, so per-address limits could be bypassed with that block.
 */
export function ipKey(ip: string): string {
  const bare = ip.replace(/^\[|\]$/g, '').split('%')[0]!;
  if (isIPv4(bare)) return bare;
  if (!isIPv6(bare)) return bare;
  const mapped = /^(?:0{0,4}:){0,5}ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(bare);
  if (mapped && isIPv4(mapped[1]!)) return mapped[1]!;
  return `${expandIPv6(bare).slice(0, 4).join(':')}::/64`;
}

/** The 8 groups of an IPv6 address, lower case, without leading zeros. */
function expandIPv6(ip: string): string[] {
  let groupsText = ip.toLowerCase();
  // An embedded IPv4 tail counts as two groups.
  const v4 = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(groupsText);
  if (v4) {
    const [a, b, c, d] = v4[1]!.split('.').map(Number) as [number, number, number, number];
    groupsText =
      groupsText.slice(0, -v4[1]!.length) + `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, tail] = groupsText.split('::') as [string, string | undefined];
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const fill = tail === undefined ? [] : Array<string>(8 - left.length - right.length).fill('0');
  return [...left, ...fill, ...right].map((g) => parseInt(g, 16).toString(16));
}
