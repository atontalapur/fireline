// Rate limits on the routes that spend GCP credit (#52). resolve_area takes its token before the
// body is parsed; hotspots.csv takes it once the request has passed validation.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireTools } from "@/lib/fire-tools";
import { LIMITS, clearRateLimits } from "@/lib/rate-limit";
import { GET as hotspotsGet } from "./hotspots.csv/route";
import { POST as toolsPost } from "./tools/[name]/route";

const IP = "203.0.113.7";

const tool = (name: string, body: unknown, ip = IP) =>
  toolsPost(
    new Request(`http://localhost/api/tools/${name}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": ip },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ name }) },
  );

beforeEach(() => {
  clearRateLimits();
  vi.spyOn(fireTools.resolve_area, "execute").mockResolvedValue({ label: "Somewhere", region: null, cells: [], cell_count: 0 } as never);
});
afterEach(() => vi.restoreAllMocks());

describe("rate limits", () => {
  it("limits resolve_area per client", async () => {
    for (let i = 0; i < LIMITS.resolveArea.capacity; i++)
      expect((await tool("resolve_area", { name: "Fresno" })).status).toBe(200);
    const res = await tool("resolve_area", { name: "Fresno" });
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBeTruthy();
    expect((await tool("resolve_area", { name: "Fresno" }, "198.51.100.1")).status).toBe(200);
  });

  it("leaves the other tools unlimited", async () => {
    for (let i = 0; i < LIMITS.resolveArea.capacity + 2; i++)
      expect((await tool("get_series", {})).status).not.toBe(429);
  });

  const hotspots = async (query: string) => {
    const res = await hotspotsGet(
      new Request(`http://localhost/api/hotspots.csv?${query}`, { headers: { "X-Forwarded-For": IP } }),
    );
    await res.body?.cancel();
    return res.status;
  };
  const VALID = "region=pantanal&start=2020-01&end=2020-12";

  it("limits hotspots.csv per client", async () => {
    for (let i = 0; i < LIMITS.hotspotsCsv.capacity; i++) expect(await hotspots(VALID)).toBe(200);
    expect(await hotspots(VALID)).toBe(429);
  });

  it("doesn't count invalid hotspots.csv requests", async () => {
    const invalid = ["region=pantanal&start=2020-01", "region=nowhere&end=2020-12", "region=pantanal&start=2020-01&end=2021-01"];
    for (let i = 0; i < LIMITS.hotspotsCsv.capacity; i++)
      for (const query of invalid) expect(await hotspots(query)).toBe(400);
    expect(await hotspots(VALID)).toBe(200);
  });
});
