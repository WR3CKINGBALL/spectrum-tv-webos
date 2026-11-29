// Evaluate an expression in a TV web page via the remote inspector (port 9998), without
// touching what is on screen. Usage: node cdp_eval.js <host> <url-substring> <expression-file>
const fs = require('fs');
const [host, match, exprFile] = process.argv.slice(2);
(async () => {
  const list = await (await fetch(`http://${host}:9998/json`)).json();
  console.log('targets:', list.map(t => `${t.type} ${t.url.slice(0, 80)}`).join(' | '));
  const t = list.find(x => x.type === 'page' && x.url.includes(match));
  if (!t) { console.log('no target matching', match); process.exit(1); }
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id === 1) {
      const r = m.result && m.result.result;
      console.log(m.error ? 'ERROR ' + JSON.stringify(m.error) : (r && 'value' in r ? r.value : JSON.stringify(m.result)));
      ws.close(); process.exit(0);
    }
  };
  ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: {
    expression: fs.readFileSync(exprFile, 'utf8'), awaitPromise: true, returnByValue: true } }));
  setTimeout(() => { console.log('timeout'); process.exit(2); }, 20000);
})().catch(e => { console.log('fail', e.message); process.exit(1); });
