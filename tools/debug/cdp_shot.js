// Screenshot a TV page via the inspector: node cdp_shot.js <host> <url-substring> <out.png>
const fs = require('fs');
const [host, match, out] = process.argv.slice(2);
(async () => {
  const list = await (await fetch(`http://${host}:9998/json`)).json();
  const t = list.find(x => x.type === 'page' && x.url.includes(match));
  if (!t) { console.log('no target matching', match); process.exit(1); }
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id !== 1) return;
    if (m.error || !m.result || !m.result.data) { console.log('capture failed', JSON.stringify(m.error || m.result).slice(0, 300)); process.exit(2); }
    fs.writeFileSync(out, Buffer.from(m.result.data, 'base64'));
    console.log('saved', out, fs.statSync(out).size, 'bytes');
    process.exit(0);
  };
  ws.send(JSON.stringify({ id: 1, method: 'Page.captureScreenshot', params: {} }));
  setTimeout(() => { console.log('timeout'); process.exit(3); }, 20000);
})().catch(e => { console.log('fail', e.message); process.exit(1); });
