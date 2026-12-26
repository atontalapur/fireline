// Request parsing for the CSV routes: POST JSON, POST form (field `request` holding the JSON, so a
// native form submit downloads the file) and GET query params (so a plain URL works).
import type { SeriesRequest } from "@/lib/contracts";
import { SeriesError } from "@/lib/series/area";
import { parseSeriesRequest, readJson } from "@/lib/series/request";

/** GET params: region or cells (comma-separated), start, end, baseline ("2003,2022"). */
export function requestFromSearchParams(params: URLSearchParams): unknown {
  const out: Record<string, unknown> = {};
  const region = params.get("region");
  const cells = params.get("cells");
  if (region) out.region = region;
  if (cells) out.cells = cells.split(",").map((c) => c.trim()).filter(Boolean);
  for (const key of ["start", "end"] as const) {
    const v = params.get(key);
    if (v) out[key] = v;
  }
  const baseline = params.get("baseline");
  if (baseline) out.baseline = baseline.split(/[,\-]/).map((v) => Number(v.trim()));
  return out;
}

/** Inverse of requestFromSearchParams: query string for a GET export URL. */
export function searchParamsFor(req: SeriesRequest): string {
  const p = new URLSearchParams();
  if (req.region) p.set("region", req.region);
  if (req.cells) p.set("cells", req.cells.join(","));
  p.set("start", req.start);
  p.set("end", req.end);
  p.set("baseline", req.baseline.join(","));
  return p.toString().replaceAll("%2C", ",");
}

/** True for a native form POST (the dashboard's download buttons). */
function isFormPost(request: Request): boolean {
  const type = request.headers.get("content-type") ?? "";
  return (
    request.method === "POST" &&
    (type.includes("application/x-www-form-urlencoded") || type.includes("multipart/form-data"))
  );
}

/**
 * Error response for the CSV routes. The browser shows the answer to a form POST as a document, so
 * those get the `error` message as plain text; other callers keep the JSON. Status and headers stay.
 */
export async function csvErrorResponse(request: Request, res: Response): Promise<Response> {
  if (!isFormPost(request)) return res;
  const { error } = (await res.json()) as { error: string };
  const headers = new Headers(res.headers);
  headers.set("content-type", "text/plain; charset=utf-8");
  return new Response(error, { status: res.status, headers });
}

export async function parseCsvRequest(request: Request): Promise<SeriesRequest> {
  if (request.method === "GET") return parseSeriesRequest(requestFromSearchParams(new URL(request.url).searchParams));

  if (isFormPost(request)) {
    let raw: FormDataEntryValue | null;
    try {
      raw = (await request.formData()).get("request");
    } catch {
      throw new SeriesError("could not read the form body");
    }
    if (typeof raw !== "string") throw new SeriesError("form field `request` is missing");
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      throw new SeriesError("form field `request` must be JSON");
    }
    return parseSeriesRequest(body);
  }
  return parseSeriesRequest(await readJson(request));
}
