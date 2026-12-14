// Builds dist/, what amproved.eliot.sh serves: the site, features.json (every feature's code and a
// version the extension compares), and amproved.zip: the extension without its dev.json, with the
// features as they are now in features/ and listed in bundled.json, which it runs while user
// scripts are off.
//   bun scripts/build.mjs
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const root = join(import.meta.dir, '..');
const dist = join(root, 'dist');
rmSync(dist, { recursive: true, force: true });
cpSync(join(root, 'site'), dist, { recursive: true });

// The desktop proxy's files, so `curl -fsSL https://amproved.eliot.sh/desktop/install.sh | sh` works.
cpSync(join(root, 'desktop'), join(dist, 'desktop'), { recursive: true });

const features = readdirSync(join(root, 'features'))
  .filter((f) => f.endsWith('.js'))
  .sort()
  .map((f) => ({ name: f.slice(0, -3), code: readFileSync(join(root, 'features', f), 'utf8') }));
const version = createHash('sha256').update(JSON.stringify(features)).digest('hex').slice(0, 16);
writeFileSync(join(dist, 'features.json'), JSON.stringify({ version, features }));

const stage = join(root, '.build', 'amproved');
rmSync(join(root, '.build'), { recursive: true, force: true });
cpSync(join(root, 'extension'), stage, { recursive: true, filter: (src) => !src.endsWith('dev.json') && !/icons\/dev-/.test(src) });
// The published extension asks for ampcode.com only: the debugger and all-sites access are for
// the development copy's recording and screenshots.
const manifest = JSON.parse(readFileSync(join(stage, 'manifest.json'), 'utf8'));
manifest.permissions = manifest.permissions.filter((p) => !['debugger', 'activeTab'].includes(p));
manifest.host_permissions = ['https://ampcode.com/*'];
// The repository's manifest is the development copy's: its own name and green icon.
manifest.name = 'Amproved';
manifest.action.default_title = 'Amproved';
const prodIcons = (icons) => Object.fromEntries(Object.entries(icons).map(([n, f]) => [n, f.replace('dev-', '')]));
manifest.icons = prodIcons(manifest.icons);
manifest.action.default_icon = prodIcons(manifest.action.default_icon);
writeFileSync(join(stage, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
mkdirSync(join(stage, 'features'));
for (const f of features) writeFileSync(join(stage, 'features', `${f.name}.js`), f.code);
writeFileSync(join(stage, 'bundled.json'), JSON.stringify(features.map((f) => `features/${f.name}.js`)));
const zip = Bun.spawnSync(['zip', '-qr', join(dist, 'amproved.zip'), 'amproved'], { cwd: join(root, '.build') });
if (zip.exitCode !== 0) throw new Error(zip.stderr.toString());
rmSync(join(root, '.build'), { recursive: true, force: true });

writeFileSync(
  join(dist, '_headers'),
  `/desktop/*\n  Cache-Control: no-cache\n/features.json\n  Cache-Control: no-store\n  Access-Control-Allow-Origin: *\n/amproved.zip\n  Cache-Control: no-cache\n`,
);
console.log(`dist/ built: ${features.length} feature(s), version ${version}`);
