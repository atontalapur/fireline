// Rate limits on the routes that spend GCP credit (#52). The limit is taken before the body is
// parsed, so invalid bodies still use up tokens and no data files are needed here.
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

  it("limits hotspots.csv per client", async () => {
    const get = () => hotspotsGet(new Request("http://localhost/api/hotspots.csv", { headers: { "X-Forwarded-For": IP } }));
    for (let i = 0; i < LIMITS.hotspotsCsv.capacity; i++) expect((await get()).status).toBe(400);
    expect((await get()).status).toBe(429);
  });
});
