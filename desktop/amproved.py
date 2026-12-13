"""Amproved for the Amp desktop app: a mitmproxy add-on.

The desktop app shows https://ampcode.com in a WebKit view that cannot load extensions, so this
proxy, which sees only ampcode.com (proxy.pac sends nothing else to it), adds the features there:

- Every ampcode.com page gets <script src="/__amproved/loader.js"> at the top of <head>. The page's
  security policy already allows scripts from its own origin, so it needs no change.
- The proxy answers /__amproved/* itself; those requests never reach Amp's servers. loader.js runs
  the published features (FEATURES, refreshed every 30 seconds) that are not turned off in its
  Amproved settings tab, and runs again the ones that change, as the extension does in open tabs.
- Its second listener, PAC_PORT, serves proxy.pac for the system's automatic proxy setting.
"""

import hashlib
import json
import os
import re
import sys
import threading
import time
import urllib.parse
import urllib.request

from mitmproxy import http

FEATURES = "https://amproved.eliot.sh/features.json"
PAC_PORT = 47825
PROXY_PORT = 47824
HOST = "ampcode.com"
PREFIX = "/__amproved/"

PAC = f"""function FindProxyForURL(url, host) {{
  if (host === "{HOST}") return "PROXY 127.0.0.1:{PROXY_PORT}; DIRECT";
  return "DIRECT";
}}
"""

LOADER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "loader.js")


class Amproved:
    def __init__(self):
        self.features = {}  # name -> code
        self.fetched = 0.0
        self.lock = threading.Lock()
        self.refresh()

    def refresh(self):
        try:
            # Cloudflare turns away Python's default user agent.
            req = urllib.request.Request(FEATURES, headers={"user-agent": "Amproved-desktop"})
            with urllib.request.urlopen(req, timeout=5) as r:
                features = json.load(r)["features"]
            self.features = {f["name"]: f["code"] for f in features}
        except Exception:
            pass  # keep the last copy
        self.fetched = time.time()

    def refresh_soon(self):
        if time.time() - self.fetched < 30 or not self.lock.acquire(blocking=False):
            return

        def work():
            try:
                self.refresh()
            finally:
                self.lock.release()

        threading.Thread(target=work, daemon=True).start()

    def catalog(self):
        def tag(code, name):
            m = re.search(rf"^// @{name} (.+)$", code, re.M)
            return m.group(1).strip() if m else ""

        return [
            {
                "name": name,
                "title": tag(code, "title") or name,
                "description": tag(code, "description"),
                "version": hashlib.sha256(code.encode()).hexdigest()[:16],
            }
            for name, code in self.features.items()
        ]

    def request(self, flow: http.HTTPFlow):
        if flow.client_conn.sockname[1] == PAC_PORT:
            flow.response = http.Response.make(200, PAC, {"content-type": "application/x-ns-proxy-autoconfig"})
            return
        if flow.request.pretty_host != HOST or not flow.request.path.startswith(PREFIX):
            return
        self.refresh_soon()
        path = flow.request.path.split("?")[0][len(PREFIX):]
        js = {"content-type": "text/javascript; charset=utf-8", "cache-control": "no-store"}
        if path == "loader.js":
            print(f"{time.strftime('%H:%M:%S')} loader.js for {flow.request.headers.get('referer', '?')}", file=sys.stderr, flush=True)
            with open(LOADER, encoding="utf-8") as f:
                loader = f.read().replace("__CATALOG__", json.dumps(self.catalog()))
            flow.response = http.Response.make(200, loader, js)
        elif path == "catalog.json":
            flow.response = http.Response.make(
                200, json.dumps(self.catalog()), {"content-type": "application/json", "cache-control": "no-store"}
            )
        elif path.startswith("feature/") and path.endswith(".js"):
            code = self.features.get(urllib.parse.unquote(path[len("feature/"):-3]))
            flow.response = http.Response.make(200, code, js) if code else http.Response.make(404)
        else:
            flow.response = http.Response.make(404)

    def response(self, flow: http.HTTPFlow):
        if flow.request.pretty_host != HOST:
            return
        # Keep WebKit on this proxy: an HTTP/3 connection would go around it.
        flow.response.headers.pop("alt-svc", None)
        if not flow.response.headers.get("content-type", "").startswith("text/html") or flow.response.status_code != 200:
            return
        html = flow.response.get_text(strict=False)
        if html is None:
            return
        i = html.find("<head>")
        if i < 0:
            return
        i += len("<head>")
        # Only the tag right after <head> counts as already injected: a page can quote the tag in
        # its text, such as a thread about Amproved.
        tag = '<script src="/__amproved/loader.js"></script>'
        if html.startswith(tag, i):
            return
        flow.response.text = html[:i] + tag + html[i:]
        print(f"{time.strftime('%H:%M:%S')} injected into {flow.request.path}", file=sys.stderr, flush=True)
        self.refresh_soon()


addons = [Amproved()]
