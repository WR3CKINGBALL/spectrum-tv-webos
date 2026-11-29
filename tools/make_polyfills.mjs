// Builds src/vendor/core-js.min.js: the core-js polyfills Chrome 53 needs.
// Needs core-js-builder and esbuild: run `npm i` in tools/ first, or point SPX_DEPS at another
// folder where you ran `npm i core-js-builder esbuild`:
//   SPX_DEPS=C:\path\to\deps node tools/make_polyfills.mjs
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const deps = process.env.SPX_DEPS || join(root, 'tools');
const require = createRequire(join(deps, 'package.json'));
const builder = require('core-js-builder');
const esbuild = require('esbuild');

const code = await builder({
  modules: ['core-js/stable'],
  targets: 'chrome 53',
  format: 'bundle',
  summary: { console: { size: true, modules: false } },
});
const min = await esbuild.transform(code, { minify: true, target: 'chrome53', legalComments: 'none' });
const out = join(root, 'src', 'vendor', 'core-js.min.js');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, '/* core-js ' + require('core-js-builder/package.json').version +
  ' (MIT, Denis Pushkarev), stable features missing from Chrome 53 */\n' + min.code);
console.log('wrote', out, (min.code.length / 1024).toFixed(0) + ' KB');
