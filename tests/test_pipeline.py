"""Tests for the checks and the load. Run from the repo folder:  pytest"""

import shutil
import sqlite3
from pathlib import Path

import pandas as pd
import pytest

import load_all

ROOT = Path(__file__).resolve().parent.parent
SAMPLES = ROOT / "data" / "samples"
TEST_CASES = ROOT / "data" / "test_cases"


def good_shift():
    """A tiny shift report that passes every check."""
    base = {"ReportID": "SR-1", "Revision": 1, "Status": "Final", "Date": "2026-12-22", "Shift": "Day"}
    prod = pd.DataFrame([{**base, "LineNo": 1, "Excavator": "EX01", "Loads": 100, "BCM": 5000}])
    eq = pd.DataFrame([{**base, "Unit": "DT11", "OperatingHrs": 10.5, "DownHrs": 0.5, "StandbyHrs": 1.0}])
    return prod, eq


def test_good_shift_passes():
    assert load_all.check(*good_shift()) == []


def test_draft_is_rejected():
    prod, eq = good_shift()
    prod["Status"] = eq["Status"] = "Draft"
    assert load_all.check(prod, eq) == ["Report is not Final"]


def test_negative_loads_and_bcm_are_caught():
    prod, eq = good_shift()
    prod.loc[0, ["Loads", "BCM"]] = [-41, -1435]
    problems = load_all.check(prod, eq)
    assert "Negative Loads on line 1 (EX01)" in problems
    assert "Negative BCM on line 1 (EX01)" in problems


def test_hours_over_the_shift_are_caught():
    prod, eq = good_shift()
    eq.loc[0, "OperatingHrs"] = 30.1
    assert load_all.check(prod, eq) == ["Hours over 12 for DT11 (31.6 hrs)"]


def test_blank_key_values_are_caught():
    prod, eq = good_shift()
    prod.loc[0, "Date"] = None
    assert load_all.check(prod, eq) == ["Blank Date in production data"]


def test_move_adds_a_number_when_the_name_is_taken(tmp_path):
    (tmp_path / "in").mkdir(); (tmp_path / "out").mkdir()
    (tmp_path / "out" / "shift.xlsx").write_text("first")
    (tmp_path / "in" / "shift.xlsx").write_text("second")
    moved = load_all.move(tmp_path / "in" / "shift.xlsx", tmp_path / "out")
    assert moved.name == "shift (2).xlsx"
    assert (tmp_path / "out" / "shift.xlsx").read_text() == "first"


@pytest.fixture
def pipeline(tmp_path, monkeypatch):
    """Point the loader at empty folders and a new database in a temp folder."""
    for name, folder in [("INCOMING", "incoming"), ("PROCESSED", "processed"), ("REJECTED", "rejected")]:
        (tmp_path / folder).mkdir()
        monkeypatch.setattr(load_all, name, tmp_path / folder)
    monkeypatch.setattr(load_all, "DB_PATH", tmp_path / "pipeline.db")
    monkeypatch.setattr(load_all, "LOG_PATH", tmp_path / "pipeline.log")
    return tmp_path


def drop(folder, files):
    for f in files:
        shutil.copy(f, folder / f.name)


def count(db, table):
    with sqlite3.connect(db) as conn:
        return conn.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0]


def test_reloading_the_same_files_keeps_the_clean_views_the_same(pipeline):
    samples = sorted(SAMPLES.glob("Shift Report*.xlsx"))
    drop(pipeline / "incoming", samples)
    load_all.main()
    first = (count(pipeline / "pipeline.db", "production"), count(pipeline / "pipeline.db", "equipment"))

    drop(pipeline / "incoming", samples)  # the same six files again
    load_all.main()
    assert count(pipeline / "pipeline.db", "raw_production") == 2 * first[0]
    assert (count(pipeline / "pipeline.db", "production"), count(pipeline / "pipeline.db", "equipment")) == first


def test_test_cases_load_or_reject_as_expected(pipeline):
    drop(pipeline / "incoming", sorted(SAMPLES.glob("Shift Report*.xlsx")))
    drop(pipeline / "incoming", sorted(TEST_CASES.glob("*.xlsx")))
    load_all.main()

    with sqlite3.connect(pipeline / "pipeline.db") as conn:
        log = pd.read_sql("SELECT file_name, status, reasons FROM load_log", conn)
        storm = pd.read_sql("SELECT DISTINCT Revision FROM production WHERE substr(Date, 1, 10) = '2026-12-23' AND Shift = 'Night'", conn)

    rejected = log[log.status == "rejected"].set_index("file_name")["reasons"]
    assert len(rejected) == 3
    assert any("DRAFT" in f and r == "Report is not Final" for f, r in rejected.items())
    assert any(r.startswith("Negative Loads") for r in rejected)
    assert any(r.startswith("Hours over 12 for DT14") for r in rejected)
    assert storm["Revision"].tolist() == [2]  # rev 2 replaced rev 1 in the clean view
