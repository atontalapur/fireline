"""clean -> cell_days -> splice over a small raw tree, with near-real-time (NRT) files cached."""

import json
import sys
from datetime import date
from pathlib import Path

import pandas as pd
import pytest

import cell_days
import clean
import common
import download as dl
import splice

LAT, LON = 30.9, 75.0  # inside Indian Punjab (UTC+5 h in local solar time)
SP_LAST = "2025-12-31"
SP_SENSORS = {"MODIS": ("Terra", "80"), "VIIRS_NOAA20": ("N20", "n")}


def _write(path: Path, satellite: str, confidence: str, stamps: list[str], sp: bool) -> None:
    """One detection per 'YYYY-MM-DD HHMM' UTC stamp. NRT files have no type column."""
    df = pd.DataFrame(
        {
            "latitude": LAT,
            "longitude": LON,
            "acq_date": [s.split()[0] for s in stamps],
            "acq_time": [s.split()[1] for s in stamps],
            "satellite": satellite,
            "confidence": confidence,
            "frp": 5.0,
            "daynight": "D",
        }
    )
    if sp:
        df["type"] = 0
    path.parent.mkdir(parents=True, exist_ok=True)
    df.to_csv(path, index=False)


def _entry(product: str, sensor: str, first: str, last: str) -> dict:
    return {
        "product": product,
        "sensor": sensor,
        "country": "India",
        "first_date": first,
        "last_date": last,
        "rows": 1,
        "files": [],
    }


def run_pipeline(
    tmp_path: Path, monkeypatch, *, cached: bool, listed: bool, sp_extra=(), old_rows=()
):
    """Return (monthly, coverage_month, hotspots).

    cached: NRT chunks from an earlier run are on disk. listed: the manifest has their entries,
    which download.py only writes when FIRMS_MAP_KEY is set. old_rows: (product, local_date) pairs
    added to the clean.py output, as in a hotspots file from before those rows were left out.
    """
    raw, out = tmp_path / "raw", tmp_path / "processed"
    entries = []
    days = [f"{d:%Y-%m-%d} 0600" for d in pd.date_range("2024-01-05", SP_LAST, freq="10D")]
    for sensor, (sat, conf) in SP_SENSORS.items():
        stamps = days + list(sp_extra)
        _write(raw / f"firms/SP/{sensor}/India/sp.csv", sat, conf, stamps, sp=True)
        entries.append(_entry("SP", sensor, "2024-01-01", SP_LAST))
    if cached:
        # NOAA-21 has no SP files, so its NRT starts in 2024.
        for sensor, sat, conf, first in (
            ("MODIS", "Terra", "80", "2026-09-01"),
            ("VIIRS_NOAA20", "N20", "n", "2026-08-01"),
            ("VIIRS_NOAA21", "N21", "n", "2024-01-17"),
        ):
            for s in pd.date_range(first, "2026-11-10", freq="30D"):
                e = s + pd.Timedelta(days=4)
                name = f"{sensor}_NRT_punjab_{s:%Y-%m-%d}_{e:%Y-%m-%d}.csv"
                path = raw / f"firms/NRT/{sensor}/India/chunks" / name
                _write(path, sat, conf, [f"{s:%Y-%m-%d} 0600"], sp=False)
            if listed:
                entries.append(_entry("NRT", sensor, first, "2026-11-10"))
        assert dl.merge_nrt_chunks(raw) == (5, set())
    manifest = raw / "manifest.json"
    manifest.write_text(json.dumps({"entries": entries}))

    out.mkdir()
    cal = pd.DataFrame({"region": "punjab", "month_of_year": range(1, 13)})
    cal.assign(k=0.5, k_lo=0.4, k_hi=0.6, n_years=8).to_parquet(out / "calibration.parquet")
    hot, cells = out / clean.OUTPUT_NAME, out / "cell_days_r6_month.parquet"
    for main, args in (
        (clean.main, ["--raw-dir", raw, "--out", hot]),
        (cell_days.main, ["--input", hot, "--manifest", manifest, "--out-dir", out]),
        (
            splice.main,
            ["--cell-days", cells, "--calibration", out / "calibration.parquet"]
            + ["--manifest", manifest, "--out", out / "monthly.parquet", "--no-figures"],
        ),
    ):
        monkeypatch.setattr(sys, "argv", ["stage", *map(str, args)])
        main()
        if main is clean.main and old_rows:
            part = next(hot.rglob("*.parquet"))
            row = pd.read_parquet(part, partitioning=None).head(1)
            old = pd.concat([row] * len(old_rows), ignore_index=True)
            old["product"] = [product for product, _ in old_rows]
            old["local_date"] = [date.fromisoformat(day) for _, day in old_rows]
            old.to_parquet(part.with_name("old.parquet"), index=False)
    frames = [
        pd.read_parquet(out / f) for f in ("monthly.parquet", "coverage_month.parquet", hot.name)
    ]
    for df, col in zip(frames, ("month", "month", "local_date"), strict=True):
        df[col] = pd.to_datetime(df[col])
    return frames


@pytest.fixture(autouse=True)
def _data_dirs(tmp_path, monkeypatch):
    """Keep ensure_dirs() out of the real data directory."""
    for name in ("RAW_DIR", "PROCESSED_DIR", "PUBLIC_DIR", "FIGURES_DIR"):
        monkeypatch.setattr(common, name, tmp_path / "unused" / name)


@pytest.mark.parametrize("listed", [False, True], ids=["no_map_key", "map_key"])
def test_cached_nrt_does_not_change_the_published_series(tmp_path, monkeypatch, listed):
    (tmp_path / "a").mkdir()
    (tmp_path / "b").mkdir()
    sp_only, _, _ = run_pipeline(tmp_path / "a", monkeypatch, cached=False, listed=False)
    monthly, _, hotspots = run_pipeline(tmp_path / "b", monkeypatch, cached=True, listed=listed)

    # The bug: NRT months with harmonized = 0, valid_days = 0 and provisional = false.
    assert monthly["month"].max() == pd.Timestamp("2025-12-01")
    assert (monthly["valid_days"] > 0).all()
    assert not monthly["provisional"].any()  # NOAA-21 NRT must not flag 2024 or 2025
    pd.testing.assert_frame_equal(monthly, sp_only)
    assert set(hotspots["product"]) == {"SP"}


@pytest.mark.parametrize("cached", [False, True], ids=["sp_only", "nrt_cached"])
@pytest.mark.parametrize("listed", [False, True], ids=["no_map_key", "map_key"])
def test_record_ends_in_december_2025(tmp_path, monkeypatch, cached, listed):
    # 20:00 UTC on 31 December is already 1 January in local solar time in Punjab.
    monthly, coverage, hotspots = run_pipeline(
        tmp_path, monkeypatch, cached=cached, listed=listed, sp_extra=["2025-12-31 2000"]
    )
    december = pd.Timestamp("2025-12-01")
    assert coverage["month"].max() == december
    last = coverage[coverage["month"] == december].iloc[0]
    assert last["valid_days"] == 31
    assert monthly["month"].max() == december
    assert hotspots["local_date"].max() <= pd.Timestamp("2025-12-31")
    assert not monthly["provisional"].any()
    assert (monthly["harmonized"] > 0).all()


def test_nrt_rows_in_an_old_hotspots_file_are_ignored(tmp_path, monkeypatch):
    (tmp_path / "a").mkdir()
    (tmp_path / "b").mkdir()
    expected = run_pipeline(tmp_path / "a", monkeypatch, cached=False, listed=False)
    old_rows = [("NRT", "2025-06-02"), ("NRT", "2026-09-01")]
    got = run_pipeline(tmp_path / "b", monkeypatch, cached=False, listed=False, old_rows=old_rows)
    assert set(got[2]["product"]) == {"SP", "NRT"}  # the old file really holds NRT rows
    pd.testing.assert_frame_equal(got[0], expected[0])
    pd.testing.assert_frame_equal(got[1], expected[1])


@pytest.mark.parametrize("manifest", [True, False], ids=["manifest", "no_manifest"])
def test_january_rows_in_an_old_hotspots_file_are_ignored(tmp_path, monkeypatch, manifest):
    (tmp_path / "a").mkdir()
    (tmp_path / "b").mkdir()
    if not manifest:
        monkeypatch.setattr(common, "published_manifest", lambda path: None)
    expected = run_pipeline(tmp_path / "a", monkeypatch, cached=False, listed=False)
    got = run_pipeline(
        tmp_path / "b", monkeypatch, cached=False, listed=False, old_rows=[("SP", "2026-01-01")]
    )
    assert got[2]["local_date"].max() == pd.Timestamp("2026-01-01")  # the old file really has it
    pd.testing.assert_frame_equal(got[0], expected[0])
    pd.testing.assert_frame_equal(got[1], expected[1])
