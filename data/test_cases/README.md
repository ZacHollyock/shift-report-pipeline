# Test cases (demo data)

Four made-up shift reports with something wrong, to show the pipeline's checks working. Copies also ship in `data/incoming/`, so the first run of `python src/load_all.py` handles them.

| File | What's wrong | Expected result |
|---|---|---|
| 2026-12-23 Night, rev 2, FINAL | Supervisor corrected EX02's 777 loads (+8) the next morning | Loaded, replaces rev 1 in the clean views |
| 2026-12-25 Day, rev 1, DRAFT | Backup saved mid-shift, SMU end readings not taken yet | Rejected: Report is not Final |
| 2026-12-25 Night, rev 1, FINAL | A minus sign typed in front of line 4's loads | Rejected: Negative Loads and BCM |
| 2026-12-26 Day, rev 1, FINAL | DT14 SMU end reading off by 20, giving 30.7 hours | Rejected: Hours over 12 for DT14 |

All four were exported by the shift report app's own code. The app won't mark the last one final, so its checks were switched off to make it: it stands in for a file edited after export.
