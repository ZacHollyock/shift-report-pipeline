"""Watch data/incoming and load new shift reports as they arrive.

Checks the folder every few seconds (this is called polling) and runs the
loader from load_all.py when a file is waiting. Leave it running in a
terminal and press Ctrl+C to stop.

Run from the repo folder:  python src/watch.py
"""

import time

from load_all import INCOMING, main

CHECK_EVERY = 10  # seconds between looks
SETTLE_TIME = 3   # seconds to let a file finish copying before reading it


def waiting_files():
    """Excel files in incoming, skipping Excel's ~$ lock files."""
    return [f for f in INCOMING.glob("*.xlsx") if not f.name.startswith("~$")]


def watch():
    print(f"Watching {INCOMING} for new shift reports. Press Ctrl+C to stop.")
    try:
        while True:
            if waiting_files():
                time.sleep(SETTLE_TIME)  # reading a half-copied file would fail
                main()
            time.sleep(CHECK_EVERY)
    except KeyboardInterrupt:
        print("Stopped watching.")


if __name__ == "__main__":
    watch()
