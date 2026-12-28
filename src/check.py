"""Quick look at what's in the database after a load.

Shows row counts for the raw tables and the clean views, BCM per shift from the
clean view, and the most recent entries in the load log.

Run from the repo folder:  python src/check.py
"""

import sqlite3

import pandas as pd

from load_all import DB_PATH

pd.set_option("display.width", 140)
pd.set_option("display.max_colwidth", 70)


def main():
    if not DB_PATH.exists():
        print(f"No database yet at {DB_PATH}. Run python src/load_all.py first.")
        return

    conn = sqlite3.connect(DB_PATH)

    # Raw tables keep every load; the clean views should stay the same after a re-load
    print("Row counts")
    for table in ["raw_production", "production", "raw_equipment", "equipment"]:
        count = pd.read_sql(f"SELECT COUNT(*) AS n FROM {table}", conn)["n"].iloc[0]
        print(f"  {table:<15} {count:>4} rows")

    print("\nBCM per shift (clean view)")
    print(pd.read_sql("""
        SELECT substr(Date, 1, 10) AS Date, Shift, ReportID, Revision,
               SUM(Loads) AS Loads, SUM(BCM) AS BCM, SUM(Tonnes) AS Tonnes
        FROM production
        GROUP BY ReportID
        ORDER BY Date, Shift
    """, conn).to_string(index=False))

    print("\nLatest loads and rejects")
    print(pd.read_sql("""
        SELECT logged_at, status, file_name, revision, reasons
        FROM load_log
        ORDER BY rowid DESC
        LIMIT 12
    """, conn).to_string(index=False))

    conn.close()


if __name__ == "__main__":
    main()
