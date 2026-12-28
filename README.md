# Shift report pipeline

A Python pipeline that picks up end-of-shift production reports exported from the [shift report app](https://github.com/ZacHollyock/shift-report), checks them, and stacks every shift into one SQLite database that Power BI reads.

> **All data in this repo is synthetic demo data.** Iron Wattle is a made-up site, and every name, unit, block, tonne and hour in the files is invented. Nothing comes from a real operation.

## The problem

On most mine sites, each shift's production report is a separate Excel file that gets emailed and filed. Answering "how did Pit 3 go this week?" means opening a pile of workbooks by hand, and nobody catches a typo, a half-finished draft or a report that was sent twice.

This pipeline turns that folder of files into one clean, queryable history:

- every shift report dropped into a folder is checked before it's loaded
- bad reports are kept out, moved aside and logged with the reason
- a corrected revision replaces the original, and a file sent twice is only counted once
- Power BI reads production and equipment hours for every shift from one place

## How it works

```
 data/incoming/            shift report exports (.xlsx) land here
       │
       ▼
   checks  ───── fail ───▶ data/rejected/   + reason in load_log
       │
      pass
       ▼
   raw tables              raw_production, raw_equipment
   (everything loaded,     file moves to data/processed/
    nothing deleted)       + entry in load_log
       │
       ▼
   clean views             production, equipment
   (latest revision of
    each report, no
    duplicates)
       │
       ▼
   Power BI
```

### Raw and clean layers

- **Raw tables** (`raw_production`, `raw_equipment`) keep every file that passed the checks, exactly as it came in, including the same file loaded twice and older revisions. Nothing is ever deleted, so you can always see what arrived and when.
- **Clean views** (`production`, `equipment`) sit on top. They keep only the highest `Revision` of each `ReportID` and drop exact duplicates. Power BI only ever reads these.
- **`load_log`** records every file: when it was handled, its report ID and revision, whether it was loaded or rejected, the row counts, and the reasons. The same lines go to `data/pipeline.log`.

### What the checks catch

| Check | Example |
|---|---|
| Not a shift report export | a random spreadsheet, a missing `Data_` tab, a damaged file |
| Report isn't Final | a draft saved as a backup mid-shift |
| Blank key values | no ReportID, Revision, Status, Date or Shift on a row |
| More than one report in a file | rows from two shifts pasted together |
| Negative loads or BCM | a minus sign typed by mistake |
| Hours over the shift length | an SMU reading typo giving a truck 30 hours in a 12 hour shift |

## Run it

Python 3.12 or later. From the repo folder:

```
python -m venv .venv
.venv\Scripts\activate            (Windows)   or   source .venv/bin/activate   (Mac/Linux)
pip install -r requirements.txt
```

Then:

1. Copy the six files from `data/samples/` into `data/incoming/`. (Four test cases are already waiting there.)
2. `python src/load_all.py` loads and checks everything in `data/incoming/`.
3. `python src/check.py` shows row counts for the raw tables and clean views, BCM per shift and the latest log entries.
4. `python src/watch.py` keeps running and loads any new file within about 10 seconds of it landing in `data/incoming/`. Ctrl+C stops it.
5. `pytest` runs the tests.

The database is `data/pipeline.db`. Delete it to start again from scratch.

### What you should see

After the first run, 7 files load and 3 are rejected:

```
Row counts
  raw_production    33 rows
  production        29 rows
  raw_equipment    140 rows
  equipment        120 rows

BCM per shift (clean view)
      Date Shift             ReportID  Revision  Loads   BCM  Tonnes
2026-12-22   Day SR-20261222-0547-L6X         1    394 17705   44472
2026-12-22 Night SR-20261222-1746-T6L         1    383 17170   43098
2026-12-23   Day SR-20261223-0549-KXC         1    386 17575   44540
2026-12-23 Night SR-20261223-1744-HUR         2    296 13225   33215
2026-12-24   Day SR-20261224-0551-ZUS         1    389 17485   43774
2026-12-24 Night SR-20261224-1748-DYY         1    361 16055   40322
```

Copy the six samples in again and rerun: the raw tables double, and the clean views and BCM figures stay exactly the same.

## The data

### Sample shifts (`data/samples/`)

Three days in a row at Iron Wattle (demo), Pit 3, day and night shift, exported by the shift report app's own code. A crew works days and B crew works nights. SMU readings carry over from shift to shift, and handover notes pick up where the last shift left off.

| Shift | What happened |
|---|---|
| 22 Dec day | Blast 3-490-005 fired at 12:45, DT19 lost 55 min to a coolant leak |
| 22 Dec night | EX01 finished ore on 3-480-012, EX02 moved faces, DT13 cut tyre |
| 23 Dec day | EX02 down 2.5 hrs on a boom hose, four of its trucks sent to EX01 |
| 23 Dec night | Storm stood the whole pit down for 95 min, ramp 2 closed |
| 24 Dec day | Blast 3-490-006 fired at 13:00, dusty afternoon, one first aid |
| 24 Dec night | DT20 parked all shift with no operator, DZ01 ripper pin |

`Site setup - Iron Wattle (demo).xlsx` is the site setup they were made with (14 trucks, two crews). It can be uploaded to the app.

### Test cases (`data/test_cases/`, also in `data/incoming/`)

Four demo files with something wrong, to show the checks working:

| File | What's wrong | Result |
|---|---|---|
| 2026-12-23 Night, rev 2, FINAL | Supervisor corrected EX02's 777 loads (+8) the next morning | Loaded, and replaces rev 1 in the clean views |
| 2026-12-25 Day, rev 1, DRAFT | Backup saved mid-shift, SMU end readings not taken yet | Rejected: Report is not Final |
| 2026-12-25 Night, rev 1, FINAL | A minus sign typed in front of one line's loads | Rejected: Negative Loads and BCM |
| 2026-12-26 Day, rev 1, FINAL | DT14 SMU end reading off by 20, giving 30.7 hours | Rejected: Hours over 12 |

The app itself won't let the last one be marked final, so it stands in for a file edited after export.

### What's in an export

The pipeline reads two locked Excel tables that every export from the app has, with the same columns every time:

| Tab | One row per |
|---|---|
| `Data_Production` | production line: excavator, material, block, destination, truck type, loads, BCM, tonnes |
| `Data_Equipment` | unit: operating, down and standby hours, availability, utilisation |

Every row carries `ReportID`, `Revision`, `Status`, `ExportedAt`, `Date`, `Shift`, `Site`, `Pit` and `Supervisor`.

## Power BI

Power BI connects to SQLite through the free SQLite ODBC driver (64-bit, `sqliteodbc_w64.exe`). In Power BI Desktop: Get Data, ODBC, Advanced options, and this connection string with your own path:

```
Driver={SQLite3 ODBC Driver};Database=C:\path\to\shift-report-pipeline\data\pipeline.db
```

Pick the `production` and `equipment` views, not the raw tables. Refresh pulls in each new load.

## In production

On a real site this would run on something that never sleeps, with a proper database instead of a file on a laptop. The check and load logic carries over almost unchanged:

- **Azure:** exports upload to Azure Blob Storage, an Azure Function runs the moment a file lands (a blob trigger), and the data goes into Azure SQL with the same raw tables and clean views. Power BI refreshes from Azure SQL.
- **Microsoft Fabric:** files land in a lakehouse and a Fabric pipeline or notebook loads them into raw and clean tables, with Power BI on top.
- **On a site server:** supervisors save to a shared network folder, the script runs as a scheduled task, and the data goes into SQL Server.

A production version would also add alerts (an email or Teams message when a file is rejected), retries when the database is briefly unavailable, and passwords kept out of the code.

## Repo layout

```
src/load_all.py     checks and loads everything in data/incoming
src/check.py        row counts, BCM per shift and the latest log entries
src/watch.py        watches data/incoming and loads new files as they land
tests/              pytest tests for the checks and the load
examples/           load_one.py, the first step of the project
data/samples/       six demo shift exports and the site setup
data/test_cases/    four demo files with problems
data/incoming/      drop files here (the test cases ship here)
data/processed/     loaded files move here
data/rejected/      rejected files move here
tools/              how the demo files were made
```

## Next steps

- Power BI report on the clean views: BCM against target by shift, availability and utilisation by unit
- Delays as a third table
- Run the load on a schedule with GitHub Actions
