# Amproved

An opinionated extension for the [Amp](https://ampcode.com) website. Changelog and download: [amproved.eliot.sh](https://amproved.eliot.sh).

Not affiliated with Amp.

## Install

1. Download [amproved.zip](https://amproved.eliot.sh/amproved.zip) and unzip it.
2. In Chrome or Helium, open `chrome://extensions` and turn on Developer mode.
3. Click Load unpacked and choose the `amproved` folder.
4. On the page that opens, turn on Allow User Scripts. With it on, new features arrive without reinstalling.

For the Amp desktop app, `curl -fsSL https://amproved.eliot.sh/desktop/install.sh | sh` (or `sh desktop/install.sh` in a checkout) runs a local proxy that adds the same features to ampcode.com. It needs mitmproxy (`brew install mitmproxy`) and asks for your password to trust a certificate that only covers ampcode.com. `sh desktop/uninstall.sh` removes it.

## How it works

Each file in `features/` is one feature: a script that runs in the ampcode.com page. Its `// @title` and `// @description` lines name it in the toolbar popup.

The extension in `extension/` is a small shell. It downloads `features.json` from the site and registers each feature as a user script, so a published change reaches every install within about 30 seconds.

## Develop

1. Load `extension/` unpacked. It has a `dev.json`, which makes it the development copy.
2. Run `bun bridge/server.mjs`. Every change under `features/` syncs to open Amp tabs.
3. `bun bridge/amp-web.mjs` runs code in a tab and lists tabs; run it without arguments for its commands.

`bun scripts/build.mjs` builds the site, `features.json` and `amproved.zip` into `dist/`. `bunx wrangler deploy` publishes them.

## License

[MIT](LICENSE)
