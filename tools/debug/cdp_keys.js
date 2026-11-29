// Send remote-style key presses to a TV page and report the player state after each.
// node cdp_keys.js <host> <url-substring> <keyCode,keyCode,...> [stateExprFile]
const fs = require('fs');
const [host, match, keys, stateFile] = process.argv.slice(2);
(async () => {
  const t = (await (await fetch(`http://${host}:9998/json`)).json()).find(x => x.type === 'page' && x.url.includes(match));
  if (!t) { console.log('no target'); process.exit(1); }
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
  let id = 0; const pending = new Map();
  ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
  const send = (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const state = stateFile ? fs.readFileSync(stateFile, 'utf8') : 'document.activeElement && document.activeElement.className';
  for (const k of keys.split(',').map(Number)) {
    for (const type of ['rawKeyDown', 'keyUp']) {
      await send('Input.dispatchKeyEvent', { type, windowsVirtualKeyCode: k, nativeVirtualKeyCode: k });
    }
    await new Promise(r => setTimeout(r, 900));
    const r = await send('Runtime.evaluate', { expression: state, returnByValue: true });
    console.log(`key ${k} ->`, r.result && r.result.result ? r.result.result.value : JSON.stringify(r).slice(0, 200));
  }
  process.exit(0);
})().catch(e => { console.log('fail', e.message); process.exit(1); });
