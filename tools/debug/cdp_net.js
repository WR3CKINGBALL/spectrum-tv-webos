// Watch a TV page's network for N seconds; prints method, URL (query stripped), status / failure.
// Never prints request or response bodies. node cdp_net.js <host> <url-substring> <secs>
const [host, match, secs = 15] = process.argv.slice(2);
(async () => {
  const list = await (await fetch(`http://${host}:9998/json`)).json();
  const t = list.find(x => x.type === 'page' && x.url.includes(match));
  if (!t) { console.log('no target'); process.exit(1); }
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  const reqs = new Map();
  const clean = u => String(u).replace(/[?#].*$/, '').slice(0, 140);
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data), p = m.params || {};
    if (m.method === 'Network.requestWillBeSent') { reqs.set(p.requestId, { m: p.request.method, u: clean(p.request.url), t: Date.now() }); }
    else if (m.method === 'Network.responseReceived') { const r = reqs.get(p.requestId); if (r) r.s = p.response.status; }
    else if (m.method === 'Network.loadingFinished') { const r = reqs.get(p.requestId); if (r) r.done = true; }
    else if (m.method === 'Network.loadingFailed') { const r = reqs.get(p.requestId); if (r) { r.fail = p.errorText + (p.blockedReason ? ' ' + p.blockedReason : ''); } }
  };
  ws.send(JSON.stringify({ id: 1, method: 'Network.enable' }));
  await new Promise(r => setTimeout(r, secs * 1000));
  console.log(`requests seen in ${secs}s: ${reqs.size}`);
  for (const r of reqs.values()) console.log(`${r.m} ${r.u} -> ${r.fail ? 'FAILED ' + r.fail : r.s ? r.s + (r.done ? '' : ' (still loading)') : 'pending'}`);
  process.exit(0);
})().catch(e => { console.log('fail', e.message); process.exit(1); });
