#!/bin/sh
# Encodes a recorded screencast (JPEG frames plus frames.json timestamps) at its real timing.
#   demos/encode.sh <framesDir> <out.mp4>
set -e
python3 - "$1" <<'PY'
import json, sys, os
d = sys.argv[1]; f = json.load(open(os.path.join(d, 'frames.json')))
out = ['ffconcat version 1.0']
for i, fr in enumerate(f):
    dur = f[i + 1]['timestamp'] - fr['timestamp'] if i + 1 < len(f) else 1/60
    out += [f"file '{fr['file']}'", f"duration {dur:.4f}"]
out.append(f"file '{f[-1]['file']}'")
open(os.path.join(d, 'list.ffconcat'), 'w').write('\n'.join(out) + '\n')
PY
ffmpeg -y -loglevel error -f concat -safe 0 -i "$1/list.ffconcat" -vf "fps=60,crop=trunc(iw/2)*2:trunc(ih/2)*2:0:0,format=yuv420p" -c:v libx264 -preset slow -crf ${CRF:-20} -movflags +faststart "$2"
