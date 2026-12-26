import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { useSeries } from "@/lib/use-series";
import { Dashboard } from "./dashboard";

vi.mock("@/lib/use-series", () => ({ useSeries: vi.fn() }));
vi.mock("@/components/area-picker/area-picker", () => ({ AreaPicker: () => null }));
vi.mock("@/components/map/hex-layer", () => ({ HexLayer: () => null }));
vi.mock("@/components/chat/analyst-chat", () => ({ AnalystChat: () => null }));

describe("Dashboard", () => {
  // Removing the frame cancels a pending download, so it can't depend on the series state (#52).
  it.each([{ status: "idle" }, { status: "loading" }, { status: "error", error: "x" }] as const)(
    "keeps the download frame while the series is $status",
    (state) => {
      vi.mocked(useSeries).mockReturnValue(state);
      expect(renderToStaticMarkup(<Dashboard bulkFiles={null} />)).toContain('title="Download"');
    },
  );
});
