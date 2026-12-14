#!/bin/sh
# Installs Amproved for the Amp desktop app (see amproved.py): a background proxy for ampcode.com
# only, a certificate authority that macOS accepts for ampcode.com and nothing else, and the
# system's automatic proxy setting pointing at it. uninstall.sh undoes all three.
#
#   sh desktop/install.sh          everything; macOS asks for your password to trust the certificate
#   sh desktop/install.sh --proxy  only the proxy and certificate, without touching system settings
#
# Without a checkout: curl -fsSL https://amproved.eliot.sh/desktop/install.sh | sh
set -eu

DIR="$HOME/Library/Application Support/Amproved"
CONF="$DIR/mitm"
LABEL=sh.eliot.amproved
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
PAC=http://127.0.0.1:47825/proxy.pac
MITMDUMP=$(command -v mitmdump || echo /opt/homebrew/bin/mitmdump)
[ -x "$MITMDUMP" ] || { echo "Needs mitmproxy: brew install mitmproxy" >&2; exit 1; }

mkdir -p "$CONF"
# Beside a checkout it copies the proxy's files; run through `curl | sh` it downloads them.
HERE=$(dirname "$0")
for f in amproved.py loader.js; do
  if [ -f "$HERE/$f" ]; then
    cp "$HERE/$f" "$DIR/$f"
  else
    curl -fsSL "https://amproved.eliot.sh/desktop/$f" -o "$DIR/$f"
  fi
done

# The name constraint limits what this authority can vouch for to ampcode.com, so trusting it
# exposes no other site even if its key leaked.
if [ ! -f "$CONF/mitmproxy-ca.pem" ]; then
  openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -sha256 \
    -subj "/CN=Amproved (ampcode.com only)" \
    -addext "basicConstraints=critical,CA:TRUE" \
    -addext "keyUsage=critical,keyCertSign,cRLSign" \
    -addext "nameConstraints=critical,permitted;DNS:ampcode.com" \
    -keyout "$CONF/key.pem" -out "$CONF/mitmproxy-ca-cert.pem" 2>/dev/null
  cat "$CONF/key.pem" "$CONF/mitmproxy-ca-cert.pem" > "$CONF/mitmproxy-ca.pem"
  rm "$CONF/key.pem"
  chmod 600 "$CONF/mitmproxy-ca.pem"
fi

mkdir -p "$HOME/Library/LaunchAgents"
cat > "$PLIST.new" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$MITMDUMP</string>
    <string>--quiet</string>
    <string>--listen-host</string><string>127.0.0.1</string>
    <string>--mode</string><string>regular@47824</string>
    <string>--mode</string><string>reverse:http://127.0.0.1:9@47825</string>
    <string>--set</string><string>confdir=$CONF</string>
    <string>--set</string><string>connection_strategy=lazy</string>
    <string>-s</string><string>$DIR/amproved.py</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardErrorPath</key><string>$DIR/proxy.log</string>
</dict>
</plist>
EOF
# A running proxy reloads amproved.py by itself when it changes, so it is restarted only when its
# settings change: while it restarts, macOS sends Amp straight to ampcode.com (the PAC file's
# DIRECT fallback) and keeps doing so for a while after it is back.
if cmp -s "$PLIST.new" "$PLIST" && launchctl print "gui/$(id -u)/$LABEL" >/dev/null 2>&1; then
  rm "$PLIST.new"
  echo "Proxy updated in place (log: $DIR/proxy.log)"
else
  mv "$PLIST.new" "$PLIST"
  launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
  while launchctl print "gui/$(id -u)/$LABEL" >/dev/null 2>&1; do sleep 0.2; done
  launchctl bootstrap "gui/$(id -u)" "$PLIST"
  echo "Proxy running on 127.0.0.1:47824 (log: $DIR/proxy.log)"
fi

[ "${1:-}" = --proxy ] && exit 0

security add-trusted-cert -r trustRoot -k "$HOME/Library/Keychains/login.keychain-db" "$CONF/mitmproxy-ca-cert.pem"
echo "Trusted the Amproved certificate for ampcode.com"

networksetup -listallnetworkservices | tail -n +2 | grep -v '^\*' | while IFS= read -r service; do
  networksetup -setautoproxyurl "$service" "$PAC" && echo "Automatic proxy on for $service"
done
echo "Quit and reopen Amp to load Amproved."
