import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const URL = pathToFileURL(path.join(ROOT, 'preview', 'knowledge-system-preview.html')).href;
const OUT = path.join(ROOT, 'preview');
const PORT = Number(process.env.PREVIEW_QA_PORT || 9347);
const profile = mkdtempSync(path.join(tmpdir(), 'dsh-preview-edge-'));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const proc = spawn(EDGE, [
  '--headless=new',
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${profile}`,
  '--no-first-run',
  '--disable-gpu',
  '--hide-scrollbars',
  '--window-size=1440,1000',
  URL
], { stdio: 'ignore' });

let ws;
try {
  let target;
  for (let attempt = 0; attempt < 80; attempt++) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      target = targets.find((item) => item.type === 'page' && item.url.startsWith('file:'));
      if (target) break;
    } catch {}
    await sleep(250);
  }
  if (!target) throw new Error('Edge page target not found');

  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });

  let nextId = 1;
  const pending = new Map();
  ws.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (!message.id) return;
    const entry = pending.get(message.id);
    if (!entry) return;
    pending.delete(message.id);
    if (message.error) entry.reject(new Error(message.error.message));
    else entry.resolve(message.result);
  });

  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });

  const waitForEvent = (method) => new Promise((resolve) => {
    const handler = (event) => {
      const message = JSON.parse(event.data);
      if (message.method !== method) return;
      ws.removeEventListener('message', handler);
      resolve(message.params);
    };
    ws.addEventListener('message', handler);
  });

  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.text || 'evaluate failed');
    return result.result.value;
  };

  const screenshot = async (name) => {
    const result = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    writeFileSync(path.join(OUT, name), Buffer.from(result.data, 'base64'));
    console.log('saved', name);
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await sleep(800);

  console.log('initial', await evaluate(`({
    title: document.title,
    tabs: [...document.querySelectorAll('.subject-tab')].map((el) => el.getAttribute('aria-pressed')),
    code: document.querySelector('.exam-card__code')?.textContent,
    modules: document.querySelectorAll('.module-btn').length,
    points: document.querySelectorAll('.point-row').length,
    detail: document.querySelector('.detail-title')?.textContent,
    overflow: document.documentElement.scrollWidth > window.innerWidth,
    height: document.body.scrollHeight
  })`));

  await evaluate(`document.querySelectorAll('.subject-tab')[1].click()`);
  await sleep(300);
  console.log('k2', await evaluate(`({
    code: document.querySelector('.exam-card__code')?.textContent,
    modules: document.querySelectorAll('.module-btn').length,
    points: document.querySelectorAll('.point-row').length,
    detail: document.querySelector('.detail-title')?.textContent,
    rows: [...document.querySelectorAll('.exam-card__row')].map((el) => el.innerText.replace(/\\s+/g, ' '))
  })`));

  await evaluate(`document.querySelectorAll('.module-btn')[3].click()`);
  await sleep(200);
  console.log('k2-m4', await evaluate(`({
    module: document.querySelector('.module-view h3')?.textContent,
    chapters: document.querySelectorAll('.chapter').length,
    points: document.querySelectorAll('.point-row').length,
    detail: document.querySelector('.detail-title')?.textContent
  })`));

  await evaluate(`document.querySelectorAll('.point-row')[5].click()`);
  await sleep(200);
  console.log('k2-m4-point', await evaluate(`({
    detail: document.querySelector('.detail-title')?.textContent,
    req: document.querySelector('.detail-tags .req')?.textContent,
    active: document.querySelectorAll('.point-row.is-active').length
  })`));

  await evaluate(`document.querySelectorAll('.point-row')[0].click()`);
  await sleep(200);
  await evaluate(`document.querySelector('#knowledge').scrollIntoView({ behavior: 'instant', block: 'start' })`);
  await sleep(300);
  await screenshot('shot-k2-knowledge.png');

  await evaluate(`document.querySelectorAll('.subject-tab')[2].click()`);
  await sleep(300);
  console.log('k3', await evaluate(`({
    tabs: document.querySelectorAll('.subject-tab').length,
    code: document.querySelector('.exam-card__code')?.textContent,
    name: document.querySelector('.exam-card__name')?.textContent,
    modules: document.querySelectorAll('.module-btn').length,
    summary: document.querySelector('#subject-summary')?.innerText,
    weightLabel: document.querySelector('.module-weight span')?.textContent,
    weight: document.querySelector('.module-weight strong')?.textContent,
    module: document.querySelector('.module-view h3')?.textContent,
    chapters: document.querySelectorAll('.chapter').length,
    points: document.querySelectorAll('.point-row').length,
    detail: document.querySelector('.detail-title')?.textContent,
    rows: [...document.querySelectorAll('.exam-card__row')].map((el) => el.innerText.replace(/\\s+/g, ' '))
  })`));

  await evaluate(`document.querySelectorAll('.module-btn')[1].click()`);
  await sleep(200);
  console.log('k3-m2', await evaluate(`({
    module: document.querySelector('.module-view h3')?.textContent,
    chapters: document.querySelectorAll('.chapter').length,
    points: document.querySelectorAll('.point-row').length,
    weightLabel: document.querySelector('.module-weight span')?.textContent,
    weight: document.querySelector('.module-weight strong')?.textContent
  })`));

  await evaluate(`document.querySelectorAll('.point-row')[0].click()`);
  await sleep(200);
  console.log('k3-m2-point', await evaluate(`({
    detail: document.querySelector('.detail-title')?.textContent,
    req: document.querySelector('.detail-tags .req')?.textContent,
    active: document.querySelectorAll('.point-row.is-active').length
  })`));

  await evaluate(`document.querySelectorAll('.module-btn')[2].click()`);
  await sleep(200);
  console.log('k3-m3', await evaluate(`({
    module: document.querySelector('.module-view h3')?.textContent,
    chapters: document.querySelectorAll('.chapter').length,
    points: document.querySelectorAll('.point-row').length,
    weight: document.querySelector('.module-weight strong')?.textContent
  })`));

  await evaluate(`document.querySelectorAll('.module-btn')[3].click()`);
  await sleep(200);
  console.log('k3-m4', await evaluate(`({
    module: document.querySelector('.module-view h3')?.textContent,
    chapters: document.querySelectorAll('.chapter').length,
    points: document.querySelectorAll('.point-row').length
  })`));

  await evaluate(`document.querySelectorAll('.module-btn')[0].click()`);
  await sleep(200);
  await evaluate(`document.querySelectorAll('.point-row')[0].click()`);
  await sleep(200);
  await evaluate(`document.querySelector('#knowledge').scrollIntoView({ behavior: 'instant', block: 'start' })`);
  await sleep(300);
  await screenshot('preview-desktop.png');

  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  const loaded = waitForEvent('Page.loadEventFired');
  await send('Page.reload');
  await loaded;
  await sleep(600);
  console.log('mobile', await evaluate(`({
    ready: document.readyState,
    width: window.innerWidth,
    visual: Math.round(window.visualViewport?.width || 0),
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
    narrow: matchMedia('(max-width: 720px)').matches,
    overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    tabs: document.querySelectorAll('.subject-tab').length,
    points: document.querySelectorAll('.point-row').length
  })`));
  await evaluate(`window.scrollTo(0, 0)`);
  await sleep(200);
  await screenshot('shot-mobile-top.png');

  await evaluate(`document.querySelector('#knowledge').scrollIntoView({ behavior: 'instant', block: 'start' })`);
  await sleep(300);
  await screenshot('shot-mobile-knowledge.png');

  await evaluate(`document.querySelectorAll('.subject-tab')[2].click()`);
  await sleep(300);
  console.log('mobile-k3', await evaluate(`({
    width: window.innerWidth,
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
    overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    code: document.querySelector('.exam-card__code')?.textContent,
    tabs: document.querySelectorAll('.subject-tab').length,
    modules: document.querySelectorAll('.module-btn').length,
    points: document.querySelectorAll('.point-row').length
  })`));
  await screenshot('shot-mobile-k3.png');
} finally {
  try { ws?.close(); } catch {}
  try { proc.kill(); } catch {}
  await sleep(500);
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
}
