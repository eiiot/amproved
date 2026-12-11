#!/bin/sh
# Removes what install.sh set up: the automatic proxy setting, the certificate, and the proxy.
set -u

DIR="$HOME/Library/Application Support/Amproved"
LABEL=sh.eliot.amproved
PAC=http://127.0.0.1:47825/proxy.pac

networksetup -listallnetworkservices | tail -n +2 | grep -v '^\*' | while IFS= read -r service; do
  if networksetup -getautoproxyurl "$service" | grep -q "$PAC"; then
    networksetup -setautoproxystate "$service" off && echo "Automatic proxy off for $service"
  fi
done

if [ -f "$DIR/mitm/mitmproxy-ca-cert.pem" ]; then
  security remove-trusted-cert "$DIR/mitm/mitmproxy-ca-cert.pem" 2>/dev/null
  security delete-certificate -c "Amproved (ampcode.com only)" "$HOME/Library/Keychains/login.keychain-db" 2>/dev/null
  echo "Removed the Amproved certificate"
fi

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null
rm -f "$HOME/Library/LaunchAgents/$LABEL.plist"
rm -rf "$DIR"
echo "Removed the proxy. Quit and reopen Amp."
