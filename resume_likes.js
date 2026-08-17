const fs = require('fs');
const path = require('path');

const OUTPUT_RAW = path.join(__dirname, 'likes_raw.txt');

const PAGES = [14, 45, 46, 47, 48, 49, 50, 51, 52, 53];

async function main() {
  const list = await fetch('http://127.0.0.1:9222/json/list').then(r => r.json());
  const target = list.find(t => t.type === 'page' && t.url.includes('bdsmlr.com/likes'));
  if (!target) {
    console.error('FAIL: no bdsmlr likes tab found');
    process.exit(1);
  }
  console.log('TARGET:', target.url);

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws error')); });

  let msgId = 0;
  const pending = new Map();
  ws.onmessage = ev => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  };
  ws.onclose = () => { console.error('WS CLOSED'); process.exit(1); };
  ws.onerror = () => { console.error('WS ERROR'); process.exit(1); };

  const send = (method, params) => new Promise(res => {
    const id = ++msgId;
    pending.set(id, res);
    ws.send(JSON.stringify({ id, method, params }));
  });
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  async function evalPage(expression) {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.result && r.result.exceptionDetails) {
      return { error: r.result.exceptionDetails.text + ' ' + (r.result.exceptionDetails.exception?.description || '') };
    }
    if (r.result && r.result.result && r.result.result.value !== undefined) {
      return { value: r.result.result.value };
    }
    return { error: 'no value returned' };
  }

  const existing = new Set(fs.readFileSync(OUTPUT_RAW, 'utf8').split('\n').filter(Boolean));
  const allIds = new Set(existing);
  console.log('existing ids:', allIds.size);

  for (const p of PAGES) {
    const expr = `(async () => {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 20000);
      try {
        const res = await fetch('https://bdsmlr.com/likes?page=${p}', { credentials: 'include', signal: ctrl.signal });
        const html = await res.text();
        return JSON.stringify({ status: res.status, len: html.length, ids: [...new Set([...html.matchAll(/\\/post\\/(\\d+)/g)].map(m => m[1]))] });
      } catch (e) {
        return JSON.stringify({ status: -1, error: String(e) });
      } finally { clearTimeout(t); }
    })()`;

    let result = await evalPage(expr);
    let attempts = 0;
    while ((result.error || (result.value && (result.value.includes('"status":-1') || result.value.includes('"status":429')))) && attempts < 4) {
      console.log(`page ${p}: retry ${attempts + 1} (${result.error || result.value})`);
      await sleep(8000);
      result = await evalPage(expr);
      attempts++;
    }

    if (result.error) { console.log(`page ${p}: ERROR ${result.error}`); continue; }

    let data;
    try { data = JSON.parse(result.value); } catch (e) { console.log(`page ${p}: bad json`); continue; }

    if (data.status === 429 || data.status === 403 || data.status === -1) {
      console.log(`page ${p}: status ${data.status} ${data.error || ''}, giving up`);
      continue;
    }

    const newIds = data.ids.filter(id => !allIds.has(id));
    newIds.forEach(id => allIds.add(id));
    console.log(`page ${p}: ${data.ids.length} ids (${newIds.length} new), total ${allIds.size}`);
    fs.writeFileSync(OUTPUT_RAW, [...allIds].join('\n'));
    await sleep(900);
  }

  console.log('DONE. total unique ids:', allIds.size);
  ws.close();
}

main().catch(e => { console.error('FATAL:', e); process.exit(1); });
