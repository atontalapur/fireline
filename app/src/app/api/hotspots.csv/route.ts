// /api/hotspots.csv: every cleaned detection in the area and date range, streamed (#21).
// At most MAX_HOTSPOT_MONTHS per request (#52).
// POST JSON, POST form (field `request`), or GET ?region=|cells=&start=&end=.
import { csvFilename, csvHeaders } from "@/lib/csv/format";
import { checkHotspotRange, hotspotsCsvStream } from "@/lib/csv/hotspots";
import { csvErrorResponse, parseCsvRequest } from "@/lib/csv/request";
import { rateLimit } from "@/lib/rate-limit";
import { errorResponse } from "@/lib/series/request";

async function handle(request: Request): Promise<Response> {
  // Each download can be over 100 MB of egress, so it's rate limited per client (#52).
  const limited = rateLimit("hotspotsCsv", request);
  if (limited) return csvErrorResponse(request, limited);
  try {
    const req = await parseCsvRequest(request);
    checkHotspotRange(req);
    const body = await hotspotsCsvStream(req);
    return new Response(body, { headers: csvHeaders(csvFilename(req, "hotspots")) });
  } catch (err) {
    return csvErrorResponse(request, errorResponse(err));
  }
}

export const GET = handle;
export const POST = handle;
