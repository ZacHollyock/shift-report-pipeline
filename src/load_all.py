"""Load shift report exports from data/incoming into a SQLite database.

For each Excel file in data/incoming:
  1. read the Data_Production and Data_Equipment tabs
  2. check them (Final status, no negative loads or BCM, hours within the shift)
  3. append good files to the raw tables and move them to data/processed
  4. move bad files to data/rejected, with the reasons logged

Every file is logged to the load_log table and to data/pipeline.log.

The raw tables keep everything that was loaded, including files dropped in twice.
The clean views (production, equipment) keep only the latest revision of each
report, with exact duplicates removed. Power BI reads the clean views.

Run from the repo folder:  python src/load_all.py
"""

import logging
import shutil
import sqlite3
from datetime import datetime
from pathlib import Path

import pandas as pd

# --- Settings ---
ROOT = Path(__file__).resolve().parent.parent  # the repo folder, wherever you run it from
INCOMING = ROOT / "data" / "incoming"
PROCESSED = ROOT / "data" / "processed"
REJECTED = ROOT / "data" / "rejected"
DB_PATH = ROOT / "data" / "pipeline.db"
LOG_PATH = ROOT / "data" / "pipeline.log"
SHIFT_HOURS = 12  # longest a shift can be

# Which tab goes into which raw table, and which clean view sits on top.
# Keep names lower case: SQLite treats Production and production as the same table.
TABLES = {
    "production": ("Data_Production", "raw_production"),
    "equipment": ("Data_Equipment", "raw_equipment"),
}

# Every row must have these filled in
KEY_COLUMNS = ["ReportID", "Revision", "Status", "Date", "Shift"]

log = logging.getLogger("pipeline")


def setup_logging():
    """Print each step to the screen and keep a copy in data/pipeline.log."""
    if log.handlers:  # already set up (watch.py calls main() many times)
        return
    log.setLevel(logging.INFO)
    fmt = logging.Formatter("%(asctime)s  %(levelname)-7s  %(message)s", "%Y-%m-%d %H:%M:%S")
    for handler in (logging.StreamHandler(), logging.FileHandler(LOG_PATH, encoding="utf-8")):
        handler.setFormatter(fmt)
        log.addHandler(handler)


def read_tab(file, sheet):
    """Read one Data_ tab, or return None if it's not in the expected format."""
    df = pd.read_excel(file, sheet_name=sheet)
    if "ReportID" not in df.columns or "Note" not in df.columns:
        return None
    return df.loc[:, "ReportID":"Note"]  # drop the snapshot note off to the right


def check(prod, eq):
    """Return a list of problems with one shift report. An empty list means it's good."""
    problems = []

    for name, df in [("production", prod), ("equipment", eq)]:
        blank = [col for col in KEY_COLUMNS if df[col].isna().any()]
        if blank:
            problems.append(f"Blank {', '.join(blank)} in {name} data")

    if (prod["Status"] != "Final").any() or (eq["Status"] != "Final").any():
        problems.append("Report is not Final")

    if prod["ReportID"].nunique() > 1 or eq["ReportID"].nunique() > 1:
        problems.append("More than one ReportID in the file")

    if (prod["Loads"] < 0).any():
        problems.append("Negative Loads on " + lines(prod, prod["Loads"] < 0))
    if (prod["BCM"] < 0).any():
        problems.append("Negative BCM on " + lines(prod, prod["BCM"] < 0))

    hours = eq[["OperatingHrs", "DownHrs", "StandbyHrs"]].fillna(0).sum(axis=1)
    over = hours > SHIFT_HOURS
    if over.any():
        units = ", ".join(f"{u} ({h:.1f} hrs)" for u, h in zip(eq.loc[over, "Unit"], hours[over]))
        problems.append(f"Hours over {SHIFT_HOURS} for {units}")

    return problems


def lines(df, mask):
    """Describe the rows that failed a check, e.g. 'line 3 (EX02)'."""
    return ", ".join(f"line {n} ({x})" for n, x in zip(df.loc[mask, "LineNo"], df.loc[mask, "Excavator"]))


def move(file, folder):
    """Move a file into a folder. If a file with that name is already there, add (2), (3)..."""
    target = folder / file.name
    n = 2
    while target.exists():
        target = folder / f"{file.stem} ({n}){file.suffix}"
        n += 1
    shutil.move(file, target)
    return target


def log_file(conn, file, status, report_id=None, revision=None, prod_rows=0, eq_rows=0, reasons=""):
    """Record what happened to one file in the load_log table."""
    conn.execute(
        """INSERT INTO load_log (logged_at, file_name, report_id, revision, status,
                                 production_rows, equipment_rows, reasons)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
        [datetime.now().isoformat(timespec="seconds"), file.name, report_id, revision,
         status, prod_rows, eq_rows, reasons],
    )
    conn.commit()


def create_log_table(conn):
    conn.execute("""
        CREATE TABLE IF NOT EXISTS load_log (
            logged_at TEXT, file_name TEXT, report_id TEXT, revision INTEGER, status TEXT,
            production_rows INTEGER, equipment_rows INTEGER, reasons TEXT
        )
    """)


def already_loaded(conn, raw, report_id, revision):
    """True if this report and revision is already in the raw table."""
    exists = conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", [raw]).fetchone()
    if not exists:
        return False
    return conn.execute(
        f"SELECT 1 FROM {raw} WHERE ReportID = ? AND Revision = ? LIMIT 1", [report_id, revision]
    ).fetchone() is not None


def create_views(conn):
    """Clean views: no exact duplicates, only the highest revision of each report."""
    for view, (_, raw) in TABLES.items():
        exists = conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", [raw]).fetchone()
        if not exists:
            continue  # nothing loaded yet, so no view to build
        conn.execute(f"""
            CREATE VIEW IF NOT EXISTS {view} AS
            SELECT DISTINCT t.*
            FROM {raw} t
            WHERE t.Revision = (
                SELECT MAX(Revision) FROM {raw} r WHERE r.ReportID = t.ReportID
            )
        """)
    conn.commit()


def reject(conn, file, reasons, report_id=None, revision=None):
    """Log why a file failed and move it to data/rejected."""
    which = f"{report_id} rev {revision}  " if report_id else ""
    log.warning("REJECTED  %s  %s%s", file.name, which, reasons)
    log_file(conn, file, "rejected", report_id, revision, reasons=reasons)
    move(file, REJECTED)
    return "rejected"


def load_file(conn, file):
    """Check one file, then load it or reject it. Returns 'loaded' or 'rejected'."""
    try:
        prod = read_tab(file, TABLES["production"][0])
        eq = read_tab(file, TABLES["equipment"][0])
    except Exception as err:  # not an Excel file, a missing tab, a damaged file...
        return reject(conn, file, f"Couldn't read the file: {err}")

    if prod is None or eq is None:
        return reject(conn, file, "Missing columns: not a shift report export")
    if prod.empty or eq.empty:
        return reject(conn, file, "No rows in the data tabs")

    report_id = prod["ReportID"].iloc[0]
    revision = int(prod["Revision"].iloc[0]) if pd.notna(prod["Revision"].iloc[0]) else None

    problems = check(prod, eq)
    if problems:
        return reject(conn, file, "; ".join(problems), report_id, revision)

    # Loading the same report twice is fine: the raw table keeps both, the clean view keeps one
    duplicate = already_loaded(conn, TABLES["production"][1], report_id, revision)
    note = "Already loaded; clean view keeps one copy" if duplicate else ""
    prod.to_sql(TABLES["production"][1], conn, if_exists="append", index=False)
    eq.to_sql(TABLES["equipment"][1], conn, if_exists="append", index=False)
    log.info("LOADED    %s  %s rev %s  %d production, %d equipment rows%s",
             file.name, report_id, revision, len(prod), len(eq), f"  ({note})" if note else "")
    log_file(conn, file, "loaded", report_id, revision, len(prod), len(eq), note)
    move(file, PROCESSED)
    return "loaded"


def main():
    """Load every shift report waiting in data/incoming."""
    setup_logging()
    for folder in (INCOMING, PROCESSED, REJECTED):
        folder.mkdir(parents=True, exist_ok=True)

    files = sorted(f for f in INCOMING.glob("*.xlsx") if not f.name.startswith("~$"))  # skip Excel's lock files
    if not files:
        log.info("Nothing to load in %s", INCOMING)
        return

    conn = sqlite3.connect(DB_PATH)
    create_log_table(conn)
    results = [load_file(conn, file) for file in files]
    create_views(conn)
    conn.close()
    log.info("Done: %d loaded, %d rejected", results.count("loaded"), results.count("rejected"))


if __name__ == "__main__":
    main()
