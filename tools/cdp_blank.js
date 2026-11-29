// Before reinstalling, send the open Spectrum page to about:blank through the TV's web inspector
// so its unload code runs and the stream session is ended properly, instead of the app being
// killed mid-stream (each killed stream seems to count against Spectrum's open-stream limit).
//   node tools/cdp_blank.js <tv-host>
const host = process.argv[2];
if (!host) { console.log('usage: node tools/cdp_blank.js <tv-host>'); process.exit(1); }
(async () => {
  let list;
  try { list = await (await fetch(`http://${host}:9998/json`, { signal: AbortSignal.timeout(4000) })).json(); }
  catch (e) { console.log('inspector not reachable; skipping'); return; }
  const t = list.find(x => x.type === 'page' && /spectrum\.(net|com)/.test(x.url));
  if (!t) { console.log('Spectrum page not open'); return; }
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: "location.href = 'about:blank'" } }));
  await new Promise(r => setTimeout(r, 2500));
  console.log('Spectrum page unloaded');
  process.exit(0);
})().catch(e => { console.log('cdp_blank:', e.message); process.exit(0); });
