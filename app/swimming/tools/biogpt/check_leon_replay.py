"""Read-only LEON replay diagnostic. Exit 1 for a measured invariant violation."""

import argparse
import hashlib
import json
import math
from pathlib import Path
import struct

PUBLIC = Path(__file__).resolve().parents[4] / "public/swimming/v5"
# spec_v5_contract.py, left-side indices. Add one for the right side.
BONES = ((5, 7, .318), (7, 9, .264), (9, 17, .184),
         (11, 13, .428), (13, 15, .418), (15, 19, .248))
FEET = (15, 16, 19, 20)
EPS_M = .001


def frames(path):
    data = path.read_bytes()
    print("SHA-256", hashlib.sha256(data).hexdigest())
    magic, size = struct.unpack_from("<4sI", data)
    start = 8 + size
    header = json.loads(data[8:start])
    expected = dict(version=1, endian="little", nJoints3d=21, nBonesQuat=13,
                    nJoints2d=17, nMuscles=20, occludedBitMask=4)
    if magic != b"SWM5" or any(header[k] != v for k, v in expected.items()):
        raise ValueError("Unexpected SWM5 layout")
    if header["phaseNames"][1] != "flip_turn":
        raise ValueError("Unexpected phase order")
    n = header["nFrames"]
    # sessionV5.ts stores columns of time, XYZ, quaternions, UV, power, confidence.
    segments = start + 4 * n * (1 + 63 + 52 + 34 + 1 + 1)
    if n <= 0 or len(data) != segments + 3*n + (-3*n) % 4 + 40*n:
        raise ValueError("Invalid SWM5 size")
    for i in range(n):
        t, = struct.unpack_from("<f", data, start + 4*i)
        xyz = struct.unpack_from("<63f", data, start + 4*(n + 63*i))
        loop, = struct.unpack_from("<H", data, segments + 2*i)
        phase = data[segments + 2*n + i]
        if not math.isfinite(t) or not all(map(math.isfinite, xyz)) or phase > 7:
            raise ValueError(f"Invalid frame {i}")
        yield loop, t, phase, [xyz[k:k+3] for k in range(0, 63, 3)]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("replay", choices=("v520", "v521"), default="v520", nargs="?")
    version = parser.parse_args().replay
    path = PUBLIC / ("session_v5_leon_m.bin" if version == "v520" else "session_v5_leon_npu_v521.bin")
    turns = []
    max_error = 0.0
    crossings = 0
    for count, (loop, t, phase, points) in enumerate(frames(path), 1):
        for a, b, length in BONES:
            for side in (0, 1):
                error = abs(math.dist(points[a+side], points[b+side]) - length)
                max_error = max(max_error, error)
        crossings += min(p[0] for p in points) < -EPS_M
        if (phase & 3) == 1:
            turns.append((min(points[j][0] for j in FEET), loop, t, phase, points))

    print(f"{count} frames, max limb error {max_error*1000:.6f} mm")
    print(f"Any joint x < -1 mm in {crossings} frames")
    if not turns:
        raise ValueError("Missing flip turns")
    minima = {}
    for x, loop, *_ in turns:
        minima[loop] = min(x, minima.get(loop, math.inf))
    print(f"Closest foot per turn, range {min(minima.values()):.6f} to "
          f"{max(minima.values()):.6f} m")
    # A constant translation preserves every segment length.
    offset = -min(minima.values())
    print(f"After shifting by {offset:.6f} m, loop {max(minima, key=minima.get)} "
          f"closest foot x = {max(minima.values()) + offset:.6f} m")
    _, loop, t, phase, points = min(turns)
    print(f"Worst turn, loop {loop}, {t:.6f} s, phase byte {phase}")
    for j in FEET:
        print(f"  joint {j} xyz (m)", *(round(x, 6) for x in points[j]))

    for label, rows in (("all", turns), ("unflagged", [r for r in turns if r[3] == 1])):
        print(f"{label} turn frames {len(rows)}, loops {len({r[1] for r in rows})}")
        for tol, joints in ((EPS_M, FEET), (.05, FEET), (.05, FEET[:2])):
            hits = [loop for _, loop, _, _, pts in rows
                    if min(pts[j][0] for j in joints) < -tol]
            print(f"  {joints} x < {-tol*1000:g} mm in {len(hits)} frames, "
                  f"{len(set(hits))} loops")
    return int(max_error > EPS_M or crossings > 0)


if __name__ == "__main__":
    raise SystemExit(main())
