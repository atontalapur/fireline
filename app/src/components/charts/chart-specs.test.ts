import * as Plot from "@observablehq/plot";
import { describe, expect, it } from "vitest";
import { loadMockSeries } from "@/components/summary/test-fixtures";
import { SEAM_SERIES } from "./chart-data";
import { annualSpec, seamSpec, seasonSpec } from "./chart-specs";

const mock = loadMockSeries();

describe("chart specs", () => {
  it("build Plot options for every chart without a DOM", () => {
    expect(seasonSpec(mock, 2025, 600).marks!.filter(Boolean)).toHaveLength(5);
    expect(seasonSpec(mock, null, 600).marks!.filter(Boolean)).toHaveLength(5);
    // rule, band, harmonized line, raw lines, marker rules, two marker labels, tip
    expect(seamSpec(mock, SEAM_SERIES, 900).marks!.filter(Boolean)).toHaveLength(8);
    // band is dropped when the harmonized series is hidden
    expect(seamSpec(mock, ["MODIS raw", "VIIRS raw"], 900).marks!.filter(Boolean)).toHaveLength(7);
    const annual = annualSpec(mock, "rank", 600);
    expect((annual.x as { domain: number[] }).domain.slice(0, 2)).toEqual([2020, 2024]);
  });

  it("keeps chart height within bounds", () => {
    expect(seamSpec(mock, SEAM_SERIES, 200).height).toBe(260);
    expect(seamSpec(mock, SEAM_SERIES, 2000).height).toBe(380);
  });

  // Past the middle, a label to the right of its line runs off the plot (#55).
  it("puts each seam label on the side of its line with more room", () => {
    const month = (y: number, m: number) => ({ ...mock.months[0], month: `${y}-${String(m).padStart(2, "0")}` });
    const months = (from: number, to: number) =>
      Array.from({ length: (to - from + 1) * 12 }, (_, i) => month(from + Math.floor(i / 12), (i % 12) + 1));
    const anchors = (from: number, to: number) =>
      seamSpec({ ...mock, months: months(from, to) }, SEAM_SERIES, 800)
        .marks!.filter((m) => m instanceof Plot.Text)
        .map((m) => (m as unknown as { textAnchor: string }).textAnchor);
    expect(anchors(2001, 2025)).toEqual(["start", "end"]);
    expect(anchors(2019, 2025)).toEqual(["start"]);
  });

  it("shortens a seam label that has no room on either side of its line", () => {
    const months = mock.months.filter((m) => m.month >= "2015-01");
    const label = (width: number) => {
      const mark = seamSpec({ ...mock, months }, SEAM_SERIES, width).marks!.find((m) => m instanceof Plot.Text);
      return (mark as unknown as { data: { label: string }[] }).data[0].label;
    };
    expect(label(325)).toBe("Scaled VIIRS starts");
    expect(label(800)).toBe("Harmonized switches to scaled VIIRS");
  });
});
