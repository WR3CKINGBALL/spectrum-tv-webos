// Breakpoint without reload: set bp (urlRegex, 1-based line), evaluate a trigger, on first hit
// evaluate an expression in the paused frame, then remove the bp and resume.
// node cdp_bp2.js <host> <url-substring> <urlRegex> <line> <triggerExpr> <inspectExpr>
const [host, match, urlRegex, line, trigger, inspect] = process.argv.slice(2);
(async () => {
  const t = (await (await fetch(`http://${host}:9998/json`)).json()).find(x => x.type === 'page' && x.url.includes(match));
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
  let id = 0; const pending = new Map();
  const send = (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  let done = false;
  ws.onmessage = async ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    if (m.method === 'Debugger.paused') {
      if (!done) {
        done = true;
        const r = await send('Debugger.evaluateOnCallFrame', { callFrameId: m.params.callFrames[0].callFrameId, expression: inspect, returnByValue: true });
        console.log('HIT:', r.result && r.result.result ? String(r.result.result.value).slice(0, 4000) : JSON.stringify(r).slice(0, 500));
        await send('Debugger.removeBreakpoint', { breakpointId: bpId });
      }
      send('Debugger.resume');
    }
  };
  await send('Debugger.enable');
  const bp = await send('Debugger.setBreakpointByUrl', { urlRegex, lineNumber: Number(line) - 1 });
  const bpId = bp.result && bp.result.breakpointId;
  console.log('bp:', JSON.stringify(bp.result && bp.result.locations));
  const tr = await send('Runtime.evaluate', { expression: trigger, returnByValue: true });
  console.log('trigger result:', JSON.stringify(tr.result && tr.result.result && tr.result.result.value));
  await new Promise(r => setTimeout(r, 1500));
  await send('Debugger.disable');
  process.exit(0);
})().catch(e => { console.log('fail', e.message); process.exit(1); });
