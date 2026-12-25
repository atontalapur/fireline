"use client";
// CSV downloads (#21). Each button is a native form POST with the request JSON in a hidden
// `request` field, so the browser streams the file to disk using the server's filename.
// The forms target a hidden iframe: a download leaves it alone, while an error (429, 400) loads
// there as plain text and is shown under the buttons, so the user stays on the dashboard (#52).
import { type ReactNode, useId, useState } from "react";
import { Download } from "lucide-react";
import type { AreaSelection } from "@/lib/contracts";
import { MAX_HOTSPOT_MONTHS, monthsInRange } from "@/lib/csv/range";
import { seriesBody } from "@/lib/use-series";
import { Button } from "@/components/ui/button";

const EXPORTS = [
  { action: "/api/analytics.csv", label: "Monthly analytics CSV", maxMonths: Infinity },
  { action: "/api/hotspots.csv", label: "Hotspot detections CSV", maxMonths: MAX_HOTSPOT_MONTHS },
] as const;

type FrameDocument = Pick<Document, "URL" | "contentType"> & { body: { textContent: string | null } | null };

/** The error to show for what the download frame loaded; null for its initial blank page. */
export function frameError(doc: FrameDocument | null): string | null {
  if (doc?.URL === "about:blank") return null;
  const text = doc?.contentType === "text/plain" ? doc.body?.textContent?.trim() : "";
  // Anything else is a proxy's error page or a failed connection, which has no message of ours.
  return text || "The download failed. Try again in a minute.";
}

export function ExportButtons({ selection, bulkFiles }: { selection: AreaSelection; bulkFiles: ReactNode }) {
  const id = useId();
  const [error, setError] = useState<string | null>(null);
  const request = JSON.stringify(seriesBody(selection));
  const months = monthsInRange(selection);

  return (
    <section aria-label="Downloads" className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {EXPORTS.map((e) => (
          <form key={e.action} method="post" action={e.action} target={`${id}-frame`} onSubmit={() => setError(null)}>
            <input type="hidden" name="request" value={request} />
            <Button
              type="submit"
              variant="outline"
              size="sm"
              disabled={months > e.maxMonths}
              aria-describedby={e.maxMonths === Infinity ? undefined : `${id}-note`}
            >
              <Download aria-hidden />
              {e.label}
            </Button>
          </form>
        ))}
      </div>
      <p id={`${id}-note`} className="text-sm text-muted-foreground">
        Hotspot CSVs cover up to {MAX_HOTSPOT_MONTHS} months per download.
        {months > MAX_HOTSPOT_MONTHS && ` Your period is ${months} months, so shorten it to download.`} {bulkFiles}
      </p>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <iframe
        name={`${id}-frame`}
        title="Download"
        hidden
        onLoad={(e) => setError(frameError(e.currentTarget.contentDocument))}
      />
    </section>
  );
}
