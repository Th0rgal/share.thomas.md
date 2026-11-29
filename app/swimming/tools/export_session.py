"""Build the browser's session JSON from open_oura and video measurements."""

import argparse
from datetime import datetime
import json
from pathlib import Path
import sqlite3
from statistics import median
import subprocess
import sys


def measurements(db, start, duration, serial):
    from epoch_time import build_epochs, is_dated, make_unix_s

    with sqlite3.connect(f"{db.resolve().as_uri()}?mode=ro", uri=True) as connection:
        devices = [row[0] for row in connection.execute("SELECT DISTINCT serial FROM events")]
        if serial is None:
            if len(devices) != 1:
                raise ValueError("Select a single ring with --serial.")
            serial = devices[0]
        rows = connection.execute(
            """SELECT ring_timestamp, tag, decoded_json, captured_unix FROM events
               WHERE serial = ? AND tag IN (65, 66, 111, 128, 133)
               ORDER BY captured_unix, id""",
            (serial,),
        ).fetchall()

    epochs = build_epochs(rows)
    unix_seconds = make_unix_s(epochs)
    channels = {"heartRate": {}, "oxygen": {}}
    for counter, tag, payload, captured in rows:
        if tag not in (0x6F, 0x80) or not payload or not is_dated(epochs, counter, captured):
            continue
        recorded = unix_seconds(counter, captured)
        if recorded is None:
            continue
        data = json.loads(payload)
        if tag == 0x80:
            time = recorded
            for ibi, quality in zip(data.get("ibi_ms", []), data.get("quality", [])):
                time += ibi / 1000
                if quality == 1 and 300 <= ibi <= 2000 and 0 <= time - start <= duration:
                    channels["heartRate"].setdefault(int(time - start), []).append(60000 / ibi)
        else:
            for index, value in enumerate(data.get("spo2_percent", [])):
                time = recorded + index - start
                if 0 < value <= 100 and 0 <= time <= duration:
                    channels["oxygen"].setdefault(round(time, 3), []).append(value)
    return {
        name: [{"time": time, "value": round(median(values), 1)} for time, values in sorted(samples.items())]
        for name, samples in channels.items()
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video", type=Path)
    parser.add_argument("oura_db", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--open-oura", required=True, type=Path, help="Path to the open_oura checkout")
    parser.add_argument("--video-start", required=True, help="Recording start as ISO 8601 with a UTC offset")
    parser.add_argument("--serial", help="Select a ring if the database contains multiple devices")
    parser.add_argument("--vision", type=Path, help="JSON with optional position, poses and passages")
    args = parser.parse_args()
    sys.path.insert(0, str(args.open_oura.resolve() / "tools"))
    start = datetime.fromisoformat(args.video_start)
    if start.utcoffset() is None:
        parser.error("--video-start requires a UTC offset")
    duration = float(subprocess.check_output([
        "ffprobe", "-v", "error", "-select_streams", "v:0",
        "-show_entries", "stream=duration", "-of", "csv=p=0", str(args.video),
    ], text=True).strip())
    vision = json.loads(args.vision.read_text()) if args.vision else {}
    series = measurements(args.oura_db, start.timestamp(), duration, args.serial)
    series["position"] = vision.get("position", [])
    session = {
        "videoStart": start.isoformat(),
        "duration": duration,
        "series": series,
        "poses": vision.get("poses", []),
        "passages": vision.get("passages", []),
    }
    args.output.write_text(json.dumps(session, ensure_ascii=False, allow_nan=False) + "\n")
    print(", ".join(f"{channel}: {len(values)} samples" for channel, values in series.items()))


if __name__ == "__main__":
    main()
