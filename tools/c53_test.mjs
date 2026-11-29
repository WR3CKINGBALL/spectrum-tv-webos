// Test the app on this PC with Chromium 53 (the TV's engine) instead of the TV.
// Starts the helper server locally, opens Chromium 53 off-screen with our user script injected
// at document start (as webOS does), loads Spectrum, then prints errors/log and saves a screenshot.
//
//   node tools/c53_test.mjs --chrome <chrome.exe> --esbuild <esbuild.exe> --work <scratch dir>
//        [--url https://watch.spectrum.net/] [--secs 60] [--keep]   (--keep leaves Chromium open)
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = Object.fromEntries(process.argv.slice(2).join(' ').split(/\s+--/).filter(Boolean)
  .map(s => s.replace(/^--/, '').split(/\s+(.*)/s)).map(([k, v]) => [k, v === undefined ? true : v.trim()]));
const work = args.work || join(root, '.c53');
const url = args.url || 'https://watch.spectrum.net/';
const secs = Number(args.secs || 60);
const UA = JSON.parse(readFileSync(join(root, 'app', 'appinfo.json'), 'utf8')).vendorExtension.userAgent;
const PORT = 9333;
mkdirSync(join(work, 'cache'), { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));

// 1. helper server (same code the TV runs)
const logFile = join(work, 'spectrumtv.log');
writeFileSync(logFile, '');
let server = null;
const up = await fetch('http://127.0.0.1:8765/health').then(r => r.ok).catch(() => false);
if (!up) {
  server = spawn(process.execPath, [join(root, 'app', 'server', 'server.js')], {
    env: { ...process.env, SPX_ESBUILD: args.esbuild, SPX_CURL: 'curl', SPX_CACHE: join(work, 'cache'), SPX_LOG: logFile },
    stdio: 'inherit',
  });
  await sleep(800);
}

// 2. user script, built the same way as tools/build.py does
execBuild();
const userScript = readFileSync(join(work, 'userScript.js'), 'utf8');

// 3. Chromium 53, off-screen
const chrome = spawn(args.chrome, [
  `--user-data-dir=${join(work, 'profile')}`, `--remote-debugging-port=${PORT}`, `--user-agent=${UA}`,
  '--allow-running-insecure-content', '--no-first-run', '--no-default-browser-check', '--disable-sync',
  '--disable-background-networking', '--disable-component-update', '--window-size=1920,1080',
  '--window-position=-3000,0', '--force-device-scale-factor=1', 'about:blank',
], { stdio: 'ignore' });

let target;
for (let i = 0; i < 40 && !target; i++) {
  await sleep(500);
  target = await fetch(`http://127.0.0.1:${PORT}/json`).then(r => r.json()).then(l => l.find(t => t.type === 'page')).catch(() => null);
}
if (!target) { console.log('Chromium did not start'); cleanup(1); }

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
let id = 0;
const pending = new Map();
const events = [];
const reqs = new Map();
ws.onmessage = ev => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  const p = m.params || {};
  if (m.method === 'Console.messageAdded') {
    const c = p.message;
    if (c.level === 'error' || c.level === 'warning') events.push(`console.${c.level}: ${c.text.slice(0, 300)} ${c.url ? '@' + c.url.slice(0, 120) + ':' + c.line : ''}`);
  } else if (m.method === 'Runtime.exceptionThrown') {
    const d = p.exceptionDetails || {};
    events.push(`exception: ${(d.exception && d.exception.description || d.text || '').slice(0, 300)} @${(d.url || '').slice(0, 120)}:${d.lineNumber}`);
  } else if (m.method === 'Network.requestWillBeSent') {
    reqs.set(p.requestId, p.request.url);
  } else if (m.method === 'Network.loadingFailed') {
    if (!p.canceled) events.push(`net FAIL ${p.errorText} ${p.blockedReason || ''} ${String(reqs.get(p.requestId)).slice(0, 160)}`);
  } else if (m.method === 'Network.responseReceived') {
    if (p.response.status >= 400) events.push(`net ${p.response.status} ${p.response.url.slice(0, 160)}`);
  }
};
const send = (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });

for (const d of ['Page', 'Runtime', 'Network', 'Console']) await send(d + '.enable');
const inj = await send('Page.addScriptToEvaluateOnLoad', { scriptSource: userScript });
if (inj.error) console.log('inject error', inj.error);
await send('Page.navigate', { url });
console.log(`loading ${url} for ${secs}s ...`);
await sleep(secs * 1000);

const summary = await send('Runtime.evaluate', {
  returnByValue: true,
  expression: `JSON.stringify({href: location.href, title: document.title, angular: typeof angular,
    elements: document.getElementsByTagName('*').length,
    text: (document.body ? document.body.innerText : '').replace(/\\s+/g, ' ').slice(0, 700),
    spx: window.__spx ? window.__spx.log.slice(-25) : 'no __spx'})`,
});
const shot = await send('Page.captureScreenshot');
if (shot.result) writeFileSync(join(work, 'screenshot.png'), Buffer.from(shot.result.data, 'base64'));

console.log('\n=== events (' + events.length + ') ===');
[...new Set(events)].slice(0, 60).forEach(e => console.log(e));
console.log('\n=== page ===');
try { const s = JSON.parse(summary.result.result.value); console.log(JSON.stringify(s, null, 1)); } catch { console.log(JSON.stringify(summary).slice(0, 2000)); }
console.log('\n=== helper log (tail) ===');
console.log(readFileSync(logFile, 'utf8').split('\n').slice(-40).join('\n'));
console.log('screenshot:', join(work, 'screenshot.png'));
cleanup(0);

function cleanup(code) {
  if (!args.keep) { try { chrome.kill(); } catch {} }
  if (server && !args.keep) { try { server.kill(); } catch {} }
  setTimeout(() => process.exit(code), 300);
}

function execBuild() {
  const parts = [['core-js polyfills', 'src/vendor/core-js.min.js'], ['shims', 'src/shims.js'], ['keyboard', 'src/keyboard.js'], ['spectrumtv', 'src/userscript.js']];
  const out = parts.map(([name, p]) => `try {\n${readFileSync(join(root, p), 'utf8')}\n} catch (e) { (window.__spxShimErrors = window.__spxShimErrors || []).push(${JSON.stringify(name)} + ": " + e); }`);
  writeFileSync(join(work, 'userScript.js'), out.join('\n'));
}
