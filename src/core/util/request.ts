import 'server-only';
import { headers } from 'next/headers';
import { isIP } from 'node:net';
import { env } from '@core/env';
import { hashIp, hashWideNetwork, newId } from '@core/security/crypto';
import { withoutPort } from '@core/security/ip';

/**
 * Request context helpers.
 *
 * The client IP is what rate limiting, brute-force lockout and abuse
 * investigation are keyed on, so getting it from a header a client can write is
 * the difference between a limit and a suggestion.
 *
 * `X-Forwarded-For` is counted from the RIGHT: entries on the left are whatever
 * the client sent, while each proxy appends the address it actually saw.
 * `TRUSTED_PROXY_COUNT` says how many of those trailing entries were written by
 * infrastructure we control, so entry `length - N` is the first one a client
 * could not have forged.
 *
 * `TRUSTED_PROXY_COUNT=0` means the app is reached directly. There is then no
 * proxy to have written any of these headers, so every one of them is ignored:
 * on a direct connection a forwarded header is a claim, and honouring it would
 * let a single caller spread its requests over an unlimited number of
 * rate-limit buckets and never hit a limit. Without an address the limits still
 * apply — they collapse into one shared bucket, which is a degradation rather
 * than a hole — and `npm run env:check` says so for a production deployment.
 *
 * A single-address header (`X-Real-IP`, `CF-Connecting-IP`, `True-Client-IP`,
 * `Fly-Client-IP`) is read only when `CLIENT_IP_HEADER` names it, and then it is
 * the only header read: whether a proxy overwrites such a header or passes on
 * what the browser wrote is something only the deployment knows, and guessing
 * handed the rate-limit bucket to the caller.
 */

export async function clientIp(): Promise<string | null> {
  const trusted = env.TRUSTED_PROXY_COUNT;
  if (trusted <= 0) return null;

  const h = await headers();
  const named = env.CLIENT_IP_HEADER;
  if (named && named !== 'x-forwarded-for') {
    const value = withoutPort(h.get(named)?.trim() ?? '');
    return value && isIP(value) ? value : null;
  }
  const forwarded = h.get('x-forwarded-for');
  if (!forwarded) return null;
  const parts = forwarded.split(',').map((p) => p.trim()).filter(Boolean);
  // Fewer entries than trusted proxies means the chain is shorter than the
  // deployment claims; the leftmost entry is then the earliest one that a
  // proxy, not a client, could have written.
  const entry = parts[Math.max(0, parts.length - trusted)];
  // Some proxies write the client's port too (`203.0.113.7:50123`). Read as
  // "not an address", it put every visitor into one shared bucket.
  const candidate = entry ? withoutPort(entry) : entry;
  // Anything that is not an address is a forged entry, not a client.
  return candidate && isIP(candidate) ? candidate : null;
}

export async function clientIpHash(): Promise<string | null> {
  return hashIp(await clientIp());
}

/** The hashed wider network of the client (an IPv6 /48), or null. */
export async function clientWideNetworkHash(): Promise<string | null> {
  return hashWideNetwork(await clientIp());
}

/**
 * The id a request is logged and audited under. A proxy that assigns one is
 * honoured so the two logs can be joined; anything else — too long, or not an
 * id at all — is replaced, because this value ends up in the audit trail and
 * in error responses.
 */
const REQUEST_ID = /^[A-Za-z0-9_.:-]{1,64}$/;

export async function requestId(): Promise<string> {
  const h = await headers();
  const given = h.get('x-request-id');
  return given && REQUEST_ID.test(given) ? given : newId('req');
}

export async function userAgent(): Promise<string> {
  const h = await headers();
  return (h.get('user-agent') ?? '').slice(0, 300);
}
