import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { AreaSelection } from "@/lib/contracts";
import { REGION_PRESETS } from "@/lib/geo";
import { BulkFiles } from "./bulk-files";
import { DownloadFrame, ExportButtons, frameError } from "./export-buttons";

const selection = (start: string, end: string): AreaSelection => ({
  label: "Pantanal", region: "pantanal", cells: [], start, end, baseline: [2003, 2022], warnings: [],
});
const render = (start: string, end: string) =>
  renderToStaticMarkup(<ExportButtons selection={selection(start, end)} bulkFiles="BULK" frame="f" onSubmit={() => {}} />);
const buttons = (html: string) => html.match(/<button[^>]*>/g) ?? [];

describe("ExportButtons", () => {
  it("enables both downloads up to 12 months", () => {
    const html = render("2024-01", "2024-12");
    expect(buttons(html)).toHaveLength(2);
    for (const b of buttons(html)) expect(b).not.toMatch(/ disabled=/);
    expect(html).toContain("up to 12 months per download");
    expect(html).not.toContain("shorten it");
    expect(html).toContain("BULK");
  });

  it("disables only the hotspot download past 12 months and says why", () => {
    const html = render("2024-01", "2025-01");
    const [analytics, hotspots] = buttons(html);
    expect(analytics).not.toMatch(/ disabled=/);
    expect(hotspots).toMatch(/ disabled=/);
    expect(html).toContain("Your period is 13 months");
  });

  it("posts both forms into the given frame", () => {
    expect(render("2024-01", "2024-12").split('target="f"')).toHaveLength(3);
  });
});

describe("DownloadFrame", () => {
  const frame = (error: string | null) => renderToStaticMarkup(<DownloadFrame name="f" error={error} onError={() => {}} />);

  it("renders the hidden frame, with an alert only on an error", () => {
    expect(frame(null)).toMatch(/<iframe[^>]* name="f"|<iframe name="f"/);
    expect(frame(null)).not.toContain('role="alert"');
    expect(frame("Too many requests.")).toMatch(/role="alert"[^>]*>Too many requests\.</);
  });
});

describe("frameError", () => {
  const doc = (URL: string, contentType: string, textContent: string) => ({ URL, contentType, body: { textContent } });

  it("shows the route's plain text message", () => {
    expect(frameError(doc("http://localhost/api/hotspots.csv", "text/plain", "Too many requests. Try again in 9 s."))).toBe(
      "Too many requests. Try again in 9 s.",
    );
  });

  it("ignores the blank page and falls back for anything else", () => {
    expect(frameError(doc("about:blank", "text/html", ""))).toBeNull();
    expect(frameError(doc("http://localhost/api/hotspots.csv", "text/html", "<x>"))).toMatch(/download failed/);
    expect(frameError(null)).toMatch(/download failed/);
  });
});

describe("BulkFiles", () => {
  it("links each region's file in the bucket", () => {
    const html = renderToStaticMarkup(<BulkFiles baseUrl="https://storage.googleapis.com/b/public/v1/" />);
    for (const p of REGION_PRESETS)
      expect(html).toContain(`href="https://storage.googleapis.com/b/public/v1/hotspots_${p.key}.parquet"`);
  });

  it("links the file guide without a bucket", () => {
    expect(renderToStaticMarkup(<BulkFiles baseUrl={null} />)).toContain("contracts/README.md");
  });
});
