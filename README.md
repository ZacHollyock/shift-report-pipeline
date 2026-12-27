# Shift report pipeline

A Python pipeline that picks up end-of-shift production reports exported from the [shift report app](https://github.com/ZacHollyock/shift-report), checks them, and stacks every shift into one SQLite database that Power BI reads.

> **All data in this repo is synthetic demo data.** Iron Wattle is a made-up site, and every name, unit, block, tonne and hour in the sample files is invented. Nothing comes from a real operation.

## The goal

On most mine sites, each shift's production report is a separate Excel file that gets emailed and filed. Answering "how did Pit 3 go this week?" means opening a pile of workbooks by hand. This project turns that folder of files into one clean, queryable history:

- every final shift report is loaded once, and only once
- bad or incomplete reports are kept out and logged with a reason
- Power BI reads production, equipment hours and delays across all shifts from one place

## Folder layout

```
shift-report-pipeline/
├── data/
│   ├── samples/     six demo shift exports and the site setup file (committed)
│   ├── incoming/    drop exports here to be loaded (not committed)
│   ├── processed/   files move here once they're loaded (not committed)
│   └── rejected/    files move here if they fail the checks (not committed)
├── src/             pipeline code
└── tools/           how the demo files were made
```

To start, copy the files from `data/samples/` into `data/incoming/`.

## What's in an export

Each workbook is exactly what the shift report app exports. The tabs for people are Summary, Safety, Crew, Production, Equipment, Delays, Drill & Blast and Handover, with live Excel formulas.

The tabs for the pipeline are locked Excel tables, with the same columns in every export:

| Tab | Table | One row per |
|---|---|---|
| `ReportMetadata` | ReportMetadata | export (report ID, revision, status, validation result, capture modes, schema version) |
| `Data_Production` | ProductionData | production line (excavator, material, block, destination, truck type, loads, BCM, tonnes) |
| `Data_Equipment` | EquipmentData | unit (operating, down and standby hours, availability, utilisation) |

Every row carries `ReportID`, `Revision`, `Status`, `ExportedAt`, `Date`, `Shift`, `Site`, `Pit` and `Supervisor`. The rule from the app: load only `Final` rows, and only the highest `Revision` of each `ReportID`.

## The sample shifts

Three days in a row at Iron Wattle (demo), Pit 3, day and night shift. A crew (supervisor Priya Shah) works days and B crew (supervisor Sam Carter) works nights. SMU readings carry over from one shift to the next, and handover notes pick up where the last shift left off.

| File | What happened |
|---|---|
| 2026-12-22 Day | Normal hot day, blast 3-490-005 fired at 12:45, DT19 lost 55 min to a coolant leak |
| 2026-12-22 Night | EX01 finished ore on 3-480-012, EX02 moved faces, DT13 cut tyre, near miss at ramp 2 |
| 2026-12-23 Day | EX02 down 2.5 hrs on a boom hose, four of its trucks sent to EX01, DT12 250 hr service |
| 2026-12-23 Night | Storm stood the whole pit down 01:40 to 03:15, ramp 2 closed, DT21 retarder fault |
| 2026-12-24 Day | Blast 3-490-006 fired at 13:00, dusty afternoon, DT17 500 hr service, one first aid |
| 2026-12-24 Night | DT20 parked all shift with no operator, DZ01 ripper pin, kangaroo on the haul road |

All six are final and pass the app's own checks, so none of them should be rejected. For testing the checks later, make a bad copy on purpose (for example, a draft, a second revision of the same report, or hours that add up to more than 12).

`Site setup - Iron Wattle (demo).xlsx` is the site setup the reports were made with. It's the app's demo site with a full hauling fleet (14 trucks) and full crews, so the loads add up. You can upload it to the app under Site setup.

## Plan

1. **Load one file.** `src/load_one.py` reads `Data_Production` from one export with pandas and writes it to a `production` table in SQLite. Done when `SELECT COUNT(*) FROM production` matches the rows in the tab.
2. **Loop the folder.** Load every file in `data/incoming/`, skip any report that's already loaded (by `ReportID` and `Revision`), and move each file to `data/processed/`.
3. **Checks and rejects.** Check each file before loading it: final status, validation passed, required columns present, no negative or missing numbers, hours not over the shift length, a later revision replacing an earlier one. Failed files go to `data/rejected/` and a `rejects` table records why.
4. **Power BI.** Connect Power BI to the database and build the report: BCM against target by shift, availability and utilisation by unit, delays by cause.
5. **Trigger.** Run the pipeline when a file lands in the folder, first with `watchdog` on the laptop, then on a schedule or on push with GitHub Actions.

## Tech

Python 3, pandas, openpyxl, SQLite (comes with Python), Power BI Desktop.

## Status

Repo set up with demo data. Pipeline code not started yet.
