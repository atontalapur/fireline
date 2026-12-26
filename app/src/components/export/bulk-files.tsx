// Links to the full hotspot record per region, for ranges the CSV download doesn't cover (#52).
import { REGION_PRESETS } from "@/lib/geo";

const FILE_GUIDE = "https://github.com/atontalapur/fireline/blob/main/contracts/README.md";
const LINK = "underline underline-offset-2";

/** `baseUrl` is null when no public bucket is configured; the file guide lists the files then. */
export function BulkFiles({ baseUrl }: { baseUrl: string | null }) {
  if (!baseUrl)
    return (
      <>
        For longer ranges, use the{" "}
        <a href={FILE_GUIDE} className={LINK}>
          bulk Parquet files
        </a>
        .
      </>
    );
  return (
    <>
      For longer ranges, get the full record as Parquet:{" "}
      {REGION_PRESETS.map((p, i) => (
        <span key={p.key}>
          {i > 0 && ", "}
          <a href={`${baseUrl}hotspots_${p.key}.parquet`} className={LINK}>
            {p.name}
          </a>
        </span>
      ))}
      .
    </>
  );
}
