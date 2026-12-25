import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LIMITS, clearRateLimits, clientKey, rateLimit } from "./rate-limit";

const req = (xff?: string) =>
  new Request("http://localhost/api/x", { headers: xff === undefined ? {} : { "x-forwarded-for": xff } });

beforeEach(() => clearRateLimits());
afterEach(() => {
  delete process.env.RATE_LIMIT_PROXY_HOPS;
});

describe("clientKey", () => {
  it("uses the rightmost X-Forwarded-For entry, ignoring values the client sent", () => {
    expect(clientKey(req("1.1.1.1, 2.2.2.2, 203.0.113.7"))).toBe("203.0.113.7");
    expect(clientKey(req("203.0.113.7"))).toBe("203.0.113.7");
  });

  it("skips trusted proxy hops from the right", () => {
    process.env.RATE_LIMIT_PROXY_HOPS = "1";
    expect(clientKey(req("1.1.1.1, 203.0.113.7, 35.191.0.1"))).toBe("203.0.113.7");
  });

  it("groups IPv6 clients by /64 and unwraps IPv4-mapped addresses", () => {
    expect(clientKey(req("2001:db8:a:b:1:2:3:4"))).toBe("2001:db8:a:b::/64");
    expect(clientKey(req("2001:db8:a:b::99"))).toBe("2001:db8:a:b::/64");
    expect(clientKey(req("2001:db8::1"))).toBe("2001:db8:0:0::/64");
    expect(clientKey(req("::ffff:203.0.113.7"))).toBe("203.0.113.7");
  });

  it("falls back to a shared key without the header", () => {
    expect(clientKey(req())).toBe("unknown");
  });
});

describe("rateLimit", () => {
  const { capacity, refillMs } = LIMITS.chat;

  it("allows a burst up to capacity, then answers 429 with Retry-After", async () => {
    const t = 1_000_000;
    for (let i = 0; i < capacity; i++) expect(rateLimit("chat", req("203.0.113.7"), t)).toBeNull();
    const res = rateLimit("chat", req("203.0.113.7"), t);
    expect(res?.status).toBe(429);
    expect(res?.headers.get("Retry-After")).toBe(String(refillMs / 1000));
    expect(((await res?.json()) as { error: string }).error).toMatch(/Too many requests/);
  });

  it("refills one token per interval", () => {
    const t = 1_000_000;
    for (let i = 0; i < capacity; i++) rateLimit("chat", req("203.0.113.7"), t);
    expect(rateLimit("chat", req("203.0.113.7"), t + refillMs - 1)).not.toBeNull();
    expect(rateLimit("chat", req("203.0.113.7"), t + refillMs)).toBeNull();
    expect(rateLimit("chat", req("203.0.113.7"), t + refillMs)).not.toBeNull();
  });

  it("keeps separate buckets per client and per limit", () => {
    const t = 1_000_000;
    for (let i = 0; i < capacity; i++) rateLimit("chat", req("203.0.113.7"), t);
    expect(rateLimit("chat", req("203.0.113.7"), t)).not.toBeNull();
    expect(rateLimit("chat", req("198.51.100.1"), t)).toBeNull();
    expect(rateLimit("resolveArea", req("203.0.113.7"), t)).toBeNull();
  });

  it("can't be dodged by sending a fake X-Forwarded-For", () => {
    const t = 1_000_000;
    for (let i = 0; i < capacity; i++) rateLimit("chat", req(`10.0.0.${i}, 203.0.113.7`), t);
    expect(rateLimit("chat", req("10.0.0.99, 203.0.113.7"), t)?.status).toBe(429);
  });
});
