# tools

`make_samples.cjs` made the six demo exports in `data/samples/` and the four files in `data/test_cases/`. It isn't part of the pipeline.

It loads the real shift report app (from a clone of the `shift-report` repo, commit 1516a3e) into jsdom, fills in each made-up shift, and exports it with the app's own export code. That way the files are exactly what a supervisor would get from the app.

To run it again (Node 22, with `jsdom` installed):

```
TZ=UTC TEST_OUT=data/test_cases node tools/make_samples.cjs ../shift-report data/samples
```

It runs under `TZ=UTC` and writes Perth clock times as UTC, so the dates and times in the files read as local site time.
