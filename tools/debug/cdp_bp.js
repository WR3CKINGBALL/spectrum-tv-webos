// Breakpoint debugging on a TV page: set a breakpoint by URL+line, reload, wait for the page to be
// ready, run a trigger script, and when the breakpoint hits evaluate an expression in that frame.
// node cdp_bp.js <host> <url-substring> <urlRegex> <line1based> <readyExprFile> <triggerFile> <inspectExprFile> [secs]
const fs = require('fs');
const [host, match, urlRegex, line, readyF, trigF, inspF, secs = 40] = process.argv.slice(2);
(async () => {
  const t = (await (await fetch(`http://${host}:9998/json`)).json()).find(x => x.type === 'page' && x.url.includes(match));
  if (!t) { console.log('no target'); process.exit(1); }
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);
  let id = 0; const pending = new Map();
  const send = (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  let hits = 0;
  ws.onmessage = async ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    if (m.method === 'Debugger.paused') {
      const f = m.params.callFrames[0];
      if (m.params.reason === 'other' || (m.params.hitBreakpoints || []).length) {
        hits++;
        const r = await send('Debugger.evaluateOnCallFrame', { callFrameId: f.callFrameId, expression: fs.readFileSync(inspF, 'utf8'), returnByValue: true });
        console.log(`BREAKPOINT hit #${hits} in ${f.functionName || '(anon)'} line ${f.location.lineNumber + 1}:`);
        console.log('  ' + (r.result && r.result.result ? JSON.stringify(r.result.result.value) : JSON.stringify(r.error || r.result)).slice(0, 2500));
      }
      send('Debugger.resume');
    }
  };
  await send('Debugger.enable');
  const bp = await send('Debugger.setBreakpointByUrl', { urlRegex, lineNumber: Number(line) - 1 });
  console.log('breakpoint set:', JSON.stringify(bp.result || bp.error).slice(0, 200));
  await send('Runtime.evaluate', { expression: 'location.reload()' });
  const ready = fs.readFileSync(readyF, 'utf8');
  let ok = false;
  for (let i = 0; i < 40 && !ok; i++) {
    await new Promise(r => setTimeout(r, 1000));
    const r = await send('Runtime.evaluate', { expression: ready, returnByValue: true });
    ok = r.result && r.result.result && r.result.result.value === true;
  }
  console.log('page ready:', ok);
  await new Promise(r => setTimeout(r, 3000));
  const tr = await send('Runtime.evaluate', { expression: fs.readFileSync(trigF, 'utf8'), returnByValue: true });
  console.log('trigger:', tr.result && tr.result.result && tr.result.result.value);
  await new Promise(r => setTimeout(r, Number(secs) * 1000));
  await send('Debugger.removeBreakpoint', { breakpointId: bp.result && bp.result.breakpointId });
  await send('Debugger.disable');
  console.log('done, hits:', hits);
  process.exit(0);
})().catch(e => { console.log('fail', e.message); process.exit(1); });
