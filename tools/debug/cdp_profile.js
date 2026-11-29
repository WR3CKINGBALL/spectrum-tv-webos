// Sample a TV page's JavaScript CPU for N seconds and print the hottest functions (self time).
// node cdp_profile.js <host> <url-substring> <secs>
const [host, match, secs = 5] = process.argv.slice(2);
(async () => {
  const t = (await (await fetch(`http://${host}:9998/json`)).json()).find(x => x.type === 'page' && x.url.includes(match));
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
  let id = 0; const pending = new Map();
  ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
  const send = (method, params = {}) => new Promise(res => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  await send('Profiler.enable');
  await send('Profiler.setSamplingInterval', { interval: 1000 });
  await send('Profiler.start');
  await new Promise(r => setTimeout(r, secs * 1000));
  const res = await send('Profiler.stop');
  const p = res.result && res.result.profile;
  if (!p) { console.log('no profile', JSON.stringify(res).slice(0, 300)); process.exit(1); }
  // Chrome 53 profile: tree in p.head with hitCount per node; newer: p.nodes array
  const nodes = [];
  (function walk(n) { if (!n) return; nodes.push(n); (n.children || []).forEach(c => typeof c === 'object' ? walk(c) : null); })(p.head);
  const list = nodes.length > 1 ? nodes : (p.nodes || []);
  const total = list.reduce((s, n) => s + (n.hitCount || 0), 0) || 1;
  const agg = {};
  list.forEach(n => {
    const cf = n.callFrame || n;
    const key = `${cf.functionName || '(anon)'} @ ${(cf.url || '').replace(/\?.*/, '').split('/').pop()}:${(cf.lineNumber || 0) + 1}`;
    agg[key] = (agg[key] || 0) + (n.hitCount || 0);
  });
  console.log(`samples: ${total} over ${secs}s`);
  Object.entries(agg).sort((a, b) => b[1] - a[1]).slice(0, 25).forEach(([k, v]) => console.log(`${(100 * v / total).toFixed(1).padStart(5)}%  ${k.slice(0, 140)}`));
  process.exit(0);
})().catch(e => { console.log('fail', e.message); process.exit(1); });
