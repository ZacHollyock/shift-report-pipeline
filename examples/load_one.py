"""Step 1 of the project: load one shift report into SQLite.

The first version of the pipeline, kept to show where it started. It reads the
Data_Production tab of one export and writes it to a table. src/load_all.py
grew out of this.

Run from the repo folder:  python examples/load_one.py
"""

import sqlite3
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
FILE = ROOT / "data" / "samples" / "Shift Report - 2026-12-22 - Day Shift - Pit 3 - Iron Wattle (demo) - rev 1 - FINAL.xlsx"
DB_PATH = ROOT / "data" / "example.db"

df = pd.read_excel(FILE, sheet_name="Data_Production")
df = df.loc[:, "ReportID":"Note"]  # drop the snapshot note off to the right

conn = sqlite3.connect(DB_PATH)
df.to_sql("production", conn, if_exists="replace", index=False)
count = conn.execute("SELECT COUNT(*) FROM production").fetchone()[0]
conn.close()

print(f"Rows in the tab: {len(df)}. Rows in the table: {count}.")
