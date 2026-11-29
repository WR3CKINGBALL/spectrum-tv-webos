// Replay a TV page's console errors/warnings (Console.enable sends earlier messages too).
// node cdp_console.js <host> <url-substring> [secs]
const [host, match, secs = 3] = process.argv.slice(2);
(async () => {
  const list = await (await fetch(`http://${host}:9998/json`)).json();
  const t = list.find(x => x.type === 'page' && x.url.includes(match));
  if (!t) { console.log('no target'); process.exit(1); }
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  const seen = [];
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.method === 'Console.messageAdded') {
      const c = m.params.message;
      if (c.level === 'error' || c.level === 'warning') seen.push(`${c.level}: ${String(c.text).replace(/\s+/g, ' ').slice(0, 200)} ${c.url ? '@' + c.url.replace(/\?.*/, '').slice(-60) + ':' + c.line : ''}`);
    }
  };
  ws.send(JSON.stringify({ id: 1, method: 'Console.enable' }));
  await new Promise(r => setTimeout(r, secs * 1000));
  const uniq = [...new Set(seen)];
  console.log(`console errors/warnings: ${seen.length} (${uniq.length} unique)`);
  uniq.slice(-40).forEach(l => console.log(l));
  process.exit(0);
})().catch(e => { console.log('fail', e.message); process.exit(1); });
