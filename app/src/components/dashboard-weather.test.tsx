// @vitest-environment jsdom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AreaSelection, SeriesResponse } from "@/lib/contracts";
import { useSeries } from "@/lib/use-series";
import { Dashboard } from "./dashboard";
import { loadMockSeries } from "./summary/test-fixtures";

type AreaProps = { onChange: (selection: AreaSelection) => void };
type CalendarProps = { onSelectMonth: (month: string) => void };
const area = vi.hoisted(() => ({ change: (() => {}) as AreaProps["onChange"] }));
const calendar = vi.hoisted(() => ({ select: (() => {}) as CalendarProps["onSelectMonth"] }));

vi.mock("@/lib/use-series", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/use-series")>()),
  useSeries: vi.fn(),
}));
vi.mock("@/components/area-picker/area-picker", () => ({
  AreaPicker: ({ onChange }: AreaProps) => {
    area.change = onChange;
    return null;
  },
}));
vi.mock("@/components/calendar/burning-calendar", () => ({
  BurningCalendar: ({ onSelectMonth }: CalendarProps) => {
    calendar.select = onSelectMonth;
    return null;
  },
}));
vi.mock("@/components/map/hex-layer", () => ({ HexLayer: () => null }));
vi.mock("@/components/chat/analyst-chat", () => ({ AnalystChat: () => null }));
vi.mock("@/components/charts/trend-charts", () => ({ TrendCharts: () => null }));

const mock = loadMockSeries();
const fetchMock = vi.fn<(url: string) => Promise<Response>>(async () => new Response(null, { status: 404 }));
let root: Root;

/** The query of the last weather request. */
const asked = () => fetchMock.mock.lastCall?.[0];

function endAt(month: string) {
  const data: SeriesResponse = {
    ...mock,
    months: mock.months.filter((m) => m.month <= month),
    summary: { ...mock.summary, current: { ...mock.summary.current, month } },
  };
  vi.mocked(useSeries).mockReturnValue({ status: "ready", data });
}

async function select(end: string) {
  endAt(end);
  await act(async () =>
    area.change({
      label: "Pantanal",
      region: "pantanal",
      cells: [],
      start: "2001-01",
      end,
      baseline: [2003, 2022],
      warnings: [],
    }),
  );
}

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockClear();
  vi.mocked(useSeries).mockReturnValue({ status: "idle" });
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Dashboard bulkFiles={null} />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it("asks for weather in the latest fire month, then in the selected month", async () => {
  await select("2025-12");
  expect(asked()).toBe("/api/weather?region=pantanal&month=2025-12");
  await act(async () => calendar.select("2020-09"));
  expect(asked()).toBe("/api/weather?region=pantanal&month=2020-09");
});

it("ignores a selected month that the new date range leaves out", async () => {
  await select("2025-12");
  await act(async () => calendar.select("2020-09"));
  await select("2010-12");
  expect(asked()).toBe("/api/weather?region=pantanal&month=2010-12");
});
