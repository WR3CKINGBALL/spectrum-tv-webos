const [host, match] = process.argv.slice(2);
(async () => {
  const t = (await (await fetch(`http://${host}:9998/json`)).json()).find(x => x.type === 'page' && x.url.includes(match));
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise(r => ws.onopen = r);
  ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.method !== 'Console.messageAdded') return; const c = m.params.message;
    if (c.level === 'error' && /^ERROR/.test(c.text)) {
      console.log('TEXT:', c.text.slice(0, 300));
      (c.parameters || []).forEach((p, i) => console.log(' param', i, p.type, p.className || '', String(p.description || p.value || '').replace(/\s+/g, ' ').slice(0, 600)));
      if (c.stack && c.stack.callFrames) console.log(' stack:', c.stack.callFrames.slice(0, 6).map(f => f.functionName + '@' + f.url.replace(/\?.*/, '').slice(-30) + ':' + f.lineNumber).join(' < '));
    } };
  ws.send(JSON.stringify({ id: 1, method: 'Console.enable' }));
  setTimeout(() => process.exit(0), 3000);
})();
