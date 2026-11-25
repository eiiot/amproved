#!/bin/sh
# Renders demos/og.html to site/assets/og.png (1200x630) in a headless browser.
set -e
cd "$(dirname "$0")"
python3 -m http.server 8792 >/dev/null 2>&1 & S=$!
sleep 1
agent-browser --session amproved-og set viewport 1200 630 >/dev/null
agent-browser --session amproved-og open http://127.0.0.1:8792/og.html >/dev/null
agent-browser --session amproved-og screenshot ../site/assets/og.png >/dev/null
agent-browser --session amproved-og close >/dev/null 2>&1 || true
kill $S
