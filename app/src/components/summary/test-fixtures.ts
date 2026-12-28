// Test-only: loads the contract mock (contracts/mock/series-pantanal.json) as a SeriesResponse.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SeriesResponse } from "@/lib/contracts";

const MOCK_PATH = join(import.meta.dirname, "../../../../contracts/mock/series-pantanal.json");

export function loadMockSeries(): SeriesResponse {
  return SeriesResponse.parse(JSON.parse(readFileSync(MOCK_PATH, "utf8")));
}
