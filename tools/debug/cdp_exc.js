// Record every exception a TV page throws (caught or not) for N seconds, auto-resuming each time.
// Optionally evaluates a script first (e.g. to trigger the code path). Prints exception descriptions
// (first 220 chars) and the top call frames only.
// node cdp_exc.js <host> <url-substring> <secs> [script-file]
const fs = require('fs');
const [host, match, secs = 15, scriptFile] = process.argv.slice(2);
(async () => {
  const t = (await (await fetch(`http://${host}:9998/json`)).json()).find(x => x.type === 'page' && x.url.includes(match));
  if (!t) { console.log('no target'); process.exit(1); }
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);
  let id = 0;
  const send = (method, params = {}) => ws.send(JSON.stringify({ id: ++id, method, params }));
  const seen = [];
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.method === 'Debugger.paused') {
      const p = m.params, d = (p.data && (p.data.description || p.data.value || p.data.className)) || p.reason;
      const frames = (p.callFrames || []).slice(0, 5).map(f => `${f.functionName || '(anon)'}@${(f.url || '').replace(/\?.*/, '').split('/').pop()}:${f.location.lineNumber + 1}:${f.location.columnNumber + 1}`);
      seen.push(`${String(d).replace(/\s+/g, ' ').slice(0, 220)}\n      at ${frames.join(' < ')}`);
      send('Debugger.resume');
    } else if (m.id && m.result && m.result.result && m.result.result.value !== undefined) {
      console.log('eval:', m.result.result.value);
    }
  };
  send('Debugger.enable');
  send('Debugger.setPauseOnExceptions', { state: 'all' });
  if (scriptFile) send('Runtime.evaluate', { expression: fs.readFileSync(scriptFile, 'utf8'), returnByValue: true });
  await new Promise(r => setTimeout(r, secs * 1000));
  send('Debugger.setPauseOnExceptions', { state: 'none' });
  send('Debugger.disable');
  await new Promise(r => setTimeout(r, 300));
  console.log(`exceptions: ${seen.length}`);
  seen.slice(0, 60).forEach((s, i) => console.log(`#${i + 1} ${s}`));
  process.exit(0);
})().catch(e => { console.log('fail', e.message); process.exit(1); });
