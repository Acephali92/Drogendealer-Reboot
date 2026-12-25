/**
 * Pseudonymous fingerprints of IP address and User-Agent (T-605, ADR-015 addendum 2026-12-10, TD-037).
 *
 * The plain values are kept 7 days (abuse protection); afterwards only these HMACs remain for 30 days, to
 * spot multiple accounts. HMAC-SHA256 with FINGERPRINT_SECRET (env only, never in the repo or the
 * database), so a hash cannot be reversed by trying all IPv4 addresses. IPv6 is shortened to its /64
 * prefix (ipKey, as in the rate limits): one connection usually gets a whole /64.
 */
import { createHmac } from 'node:crypto';
import { ipKey } from './rate-limit/ip.js';

function fingerprint(secret: string, kind: 'ip' | 'ua', value: string): string {
  return createHmac('sha256', secret).update(`${kind}:${value}`, 'utf8').digest('hex');
}

export const ipFingerprint = (secret: string, ip: string) => fingerprint(secret, 'ip', ipKey(ip));
export const userAgentFingerprint = (secret: string, userAgent: string) =>
  fingerprint(secret, 'ua', userAgent);
