// Per-client token buckets for the routes that spend GCP credit (#52): free-form chat (Gemini on
// Vertex AI), resolve_area (Geocoding API) and hotspots.csv (egress, up to ~440 MB a request).
// In memory per instance, so the real ceiling is these numbers times Cloud Run --max-instances (3).

/** A bucket holds up to `capacity` requests and refills one every `refillMs`. */
export type Limit = { capacity: number; refillMs: number };

export const LIMITS = {
  // About 60 free-form questions an hour after a burst of 5.
  chat: { capacity: 5, refillMs: 60_000 },
  // About 240 lookups an hour after a burst of 10.
  resolveArea: { capacity: 10, refillMs: 15_000 },
  // About 6 downloads an hour after a burst of 3.
  hotspotsCsv: { capacity: 3, refillMs: 10 * 60_000 },
} satisfies Record<string, Limit>;
export type LimitName = keyof typeof LIMITS;

type Bucket = { tokens: number; updated: number };

/** Oldest-touched keys are dropped past this, so a flood of new IPs can't grow memory forever. */
const MAX_KEYS = 10_000;
const buckets = new Map<string, Bucket>();

/** Test helper: forget every bucket. */
export function clearRateLimits(): void {
  buckets.clear();
}

/** Expand an IPv6 address and keep its /64 prefix, since one client usually holds a whole /64. */
function ipv6Prefix(ip: string): string {
  const [head, tail = ""] = ip.toLowerCase().split("::");
  const left = head ? head.split(":") : [];
  const right = ip.includes("::") && tail ? tail.split(":") : [];
  const groups = ip.includes("::") ? [...left, ...Array(8 - left.length - right.length).fill("0"), ...right] : left;
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

/**
 * Client key for rate limiting. Google's front end appends the address it sees to
 * X-Forwarded-For; values the client sends stay on the left, so read from the right.
 * Set RATE_LIMIT_PROXY_HOPS to the number of extra trusted proxies (for example 1 behind an
 * external load balancer).
 */
export function clientKey(request: Request): string {
  const parts = (request.headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  const hops = Math.max(0, Math.trunc(Number(process.env.RATE_LIMIT_PROXY_HOPS ?? 0)) || 0);
  const ip = parts.at(-1 - hops) ?? parts[0];
  if (!ip) return "unknown";
  return ip.includes(":") && !ip.startsWith("::ffff:") ? ipv6Prefix(ip) : ip.replace(/^::ffff:/, "");
}

/**
 * Take one token for this client. Returns a 429 response when the bucket is empty, null when
 * the request may go ahead.
 */
export function rateLimit(name: LimitName, request: Request, now: number = Date.now()): Response | null {
  const { capacity, refillMs } = LIMITS[name];
  const key = `${name}:${clientKey(request)}`;
  const prev = buckets.get(key);
  const tokens = prev ? Math.min(capacity, prev.tokens + (now - prev.updated) / refillMs) : capacity;

  // Re-insert so Map order tracks recency, then trim the oldest keys.
  buckets.delete(key);
  if (tokens >= 1) {
    buckets.set(key, { tokens: tokens - 1, updated: now });
    while (buckets.size > MAX_KEYS) buckets.delete(buckets.keys().next().value as string);
    return null;
  }
  buckets.set(key, { tokens, updated: now });
  const retryAfter = Math.max(1, Math.ceil(((1 - tokens) * refillMs) / 1000));
  return Response.json(
    { error: `Too many requests. Try again in ${retryAfter} s.` },
    { status: 429, headers: { "Retry-After": String(retryAfter) } },
  );
}
