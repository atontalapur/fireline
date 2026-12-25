// Date range cap for the hotspot CSV (#52). No server imports, so the dashboard can use it too.
import type { SeriesRequest } from "@/lib/contracts";

/**
 * Most months one hotspots.csv request may cover. Rows are about 98 bytes, so the busiest 12 months
 * (Western Canada, 1.64M rows) come to about 160 MB, against about 440 MB for its full record.
 */
export const MAX_HOTSPOT_MONTHS = 12;

/** Months from start to end (YYYY-MM), both included. */
export function monthsInRange({ start, end }: Pick<SeriesRequest, "start" | "end">): number {
  const index = (month: string) => {
    const [y, m] = month.split("-").map(Number);
    return y * 12 + m;
  };
  return index(end) - index(start) + 1;
}
