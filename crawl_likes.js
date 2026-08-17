const fs = require('fs');
const path = require('path');

const OUTPUT_RAW = path.join(__dirname, 'likes_raw.txt');

async function main() {
  const list = await fetch('http://127.0.0.1:9222/json/list').then(r => r.json());
  const target = list.find(t => t.type === 'page' && t.url.includes('bdsmlr.com/likes'));
  if (!target) {
    console.error('FAIL: no bdsmlr likes tab found. Tabs:');
    list.filter(t => t.type === 'page').forEach(t => console.error('  ', t.url));
    process.exit(1);
  }
  console.log('TARGET:', target.url);

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

  let msgId = 0;
  const pending = new Map();
  ws.onmessage = ev => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    }
  };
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

  const allIds = new Set();
  const pageCounts = {};
  let emptyPages = 0;

  for (let p = 1; p <= 53; p++) {
    const expr = `(async () => {
      const res = await fetch('https://bdsmlr.com/likes?page=${p}', { credentials: 'include' });
      const html = await res.text();
      return JSON.stringify({ status: res.status, len: html.length, ids: [...new Set([...html.matchAll(/\\/post\\/(\\d+)/g)].map(m => m[1]))] });
    })()`;

    let result = await evalPage(expr);
    let attempts = 0;
    while ((result.error || (result.value && result.value.startsWith('{"status":429'))) && attempts < 5) {
      console.log(`page ${p}: error/429, retry ${attempts + 1}`);
      await sleep(5000 * (attempts + 1));
      result = await evalPage(expr);
      attempts++;
    }

    if (result.error) {
      console.log(`page ${p}: ERROR ${result.error}`);
      emptyPages++;
      continue;
    }

    let data;
    try { data = JSON.parse(result.value); } catch (e) { console.log(`page ${p}: bad json`); continue; }

    if (data.status === 429 || data.status === 403) {
      console.log(`page ${p}: status ${data.status}, giving up after retries`);
      break;
    }

    const newIds = data.ids.filter(id => !allIds.has(id));
    newIds.forEach(id => allIds.add(id));
    pageCounts[p] = data.ids.length;
    console.log(`page ${p}: ${data.ids.length} ids (${newIds.length} new), total ${allIds.size}`);

    // progressive save
    fs.writeFileSync(OUTPUT_RAW, [...allIds].join('\n'));

    if (data.ids.length === 0) emptyPages++;
    if (emptyPages >= 3) { console.log('stopping: 3 consecutive empty pages'); break; }

    await sleep(700);
  }

  console.log('DONE. total unique ids:', allIds.size);
  ws.close();
}

main().catch(e => { console.error('FATAL:', e); process.exit(1); });
