/* End-to-end browser QA for the static site.
   Run from the workspace: node teacher-exam/tools/check_site.mjs
   Uses Edge headless + CDP. Override the entry URL with SITE_URL if needed. */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EDGE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const START = process.env.SITE_URL || `${pathToFileURL(path.join(ROOT, 'index.html')).href}#/home`;
const OUT = path.join(ROOT, 'screenshots');
const PORT = Number(process.env.SITE_QA_PORT || 9351);
const profile = mkdtempSync(path.join(tmpdir(), 'dsh-site-edge-'));
mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (...args) => console.log(...args);
const assert = (condition, message) => {
  if (!condition) throw new Error(`ASSERT: ${message}`);
};
const normalize = (value) => String(value || '').replace(/\s+/g, ' ').trim();

const proc = spawn(EDGE, [
  '--headless=new',
  `--remote-debugging-port=${PORT}`,
  `--user-data-dir=${profile}`,
  '--no-first-run',
  '--disable-gpu',
  '--hide-scrollbars',
  '--window-size=1440,1000',
  'about:blank'
], { stdio: 'ignore' });

let ws;
const errors = [];
try {
  let target;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      target = targets.find((item) => item.type === 'page');
      if (target) break;
    } catch {}
    await sleep(200);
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
    if (message.id) {
      const entry = pending.get(message.id);
      if (!entry) return;
      pending.delete(message.id);
      if (message.error) entry.reject(new Error(message.error.message));
      else entry.resolve(message.result);
      return;
    }
    if (message.method === 'Runtime.exceptionThrown') {
      const details = message.params.exceptionDetails || {};
      errors.push(`exception: ${details.exception?.description || details.text || 'unknown'}`);
    }
    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
      errors.push(`console: ${message.params.args.map((arg) => arg.value || arg.description || '').join(' ')}`);
    }
    if (message.method === 'Log.entryAdded' && message.params.entry.level === 'error') {
      errors.push(`log: ${message.params.entry.text} @ ${message.params.entry.url || ''}`);
    }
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
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || 'evaluate failed');
    }
    return result.result.value;
  };

  const waitUntil = async (expression, label, timeout = 6000) => {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      try {
        if (await evaluate(expression)) return;
      } catch {}
      await sleep(100);
    }
    throw new Error(`Timed out waiting for ${label || expression}`);
  };

  const click = async (selector) => {
    const result = await evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return 'missing';
      el.click();
      return 'ok';
    })()`);
    assert(result === 'ok', `click failed: ${selector} (${result})`);
    await sleep(180);
  };

  const clickText = async (selector, text) => {
    const result = await evaluate(`(() => {
      const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((node) => node.textContent.includes(${JSON.stringify(text)}));
      if (!el) return 'missing';
      el.click();
      return 'ok';
    })()`);
    assert(result === 'ok', `click text failed: ${selector} / ${text}`);
    await sleep(180);
  };

  const text = async (selector) => normalize(await evaluate(`document.querySelector(${JSON.stringify(selector)})?.innerText || ''`));
  const hash = async () => evaluate('location.hash');
  const setValue = async (selector, value) => {
    const result = await evaluate(`(() => {
      const el = document.querySelector(${JSON.stringify(selector)});
      if (!el) return 'missing';
      el.value = ${JSON.stringify(value)};
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return 'ok';
    })()`);
    assert(result === 'ok', `setValue failed: ${selector} (${result})`);
    await sleep(180);
  };

  const overflowReport = async () => evaluate(`(() => {
    const viewport = document.documentElement.clientWidth;
    const items = [];
    const insideScroller = (el) => {
      let parent = el.parentElement;
      while (parent && parent !== document.body) {
        const style = getComputedStyle(parent);
        if (style.overflowX === 'auto' || style.overflowX === 'scroll') return true;
        parent = parent.parentElement;
      }
      return false;
    };
    const describe = (el) => {
      const rect = el.getBoundingClientRect();
      return {
        tag: el.tagName.toLowerCase(),
        cls: (el.className && el.className.baseVal) || el.className || '',
        id: el.id || '',
        left: Math.round(rect.left),
        right: Math.round(rect.right),
        width: Math.round(rect.width),
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        overflowX: getComputedStyle(el).overflowX,
        text: (el.textContent || '').trim().replace(/\\s+/g, ' ').slice(0, 60)
      };
    };
    for (const el of document.querySelectorAll('body *')) {
      const style = getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.position === 'fixed') continue;
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.right > viewport + 1 && !insideScroller(el)) items.push(describe(el));
    }
    const landmarks = {};
    for (const selector of ['.site-header', '.main', '#knowledge-content', '.subject-tabs', '.knowledge-toolbar', '.knowledge-layout', '.module-nav', '.module-list', '.module-panel', '.detail-panel', '.site-footer']) {
      const el = document.querySelector(selector);
      if (el) landmarks[selector] = describe(el);
    }
    return {
      viewport, innerWidth: window.innerWidth, outerWidth: window.outerWidth, scroll: document.documentElement.scrollWidth,
      bodyScroll: document.body.scrollWidth, bodyClient: document.body.clientWidth,
      visualViewport: window.visualViewport ? { width: window.visualViewport.width, scale: window.visualViewport.scale } : null,
      items: items.slice(0, 30), landmarks
    };
  })()`);

  const goto = async (route) => {
    await evaluate(`location.hash = ${JSON.stringify(`#/${route}`)}; true`);
    await sleep(320);
    assert((await hash()) === `#/${route}`, `route did not become #/${route} (got ${await hash()})`);
  };

  const screenshot = async (name, height = 1000, width = 1440, mobile = false) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
    await sleep(180);
    await evaluate('window.scrollTo(0, 0); true');
    await sleep(80);
    const shot = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    writeFileSync(path.join(OUT, name), Buffer.from(shot.data, 'base64'));
    log(`  screenshot ${name}`);
  };

  const reload = async () => {
    const loaded = waitForEvent('Page.loadEventFired');
    await send('Page.reload');
    await loaded;
    await sleep(450);
    await waitUntil('!!window.TEACHER_EXAM', 'site data after reload');
  };

  const questionForCurrentStem = async () => {
    const stem = await evaluate("document.querySelector('.q-stem')?.textContent || ''");
    assert(stem.trim(), 'session has no question stem');
    const q = await evaluate(`(() => {
      const q = window.TEACHER_EXAM.questions.find((item) => item.stem === ${JSON.stringify(stem)});
      return q ? { id: q.id, subject: q.subject, type: q.type, answer: q.answer, options: q.options?.length || 0 } : null;
    })()`);
    assert(q, `could not map current question stem: ${stem.slice(0, 60)}`);
    if (q.type === '单选') assert(q.options === 4, `question ${q.id} does not have 4 options`);
    return q;
  };

  const answerCurrent = async (wantCorrect) => {
    const q = await questionForCurrentStem();
    assert(q.type === '单选', `answerCurrent expects a single-choice question, got ${q.type}`);
    const index = wantCorrect ? q.answer : (q.answer + 1) % 4;
    await click(`.q-option[data-index="${index}"]`);
    await click('[data-action="submit-answer"]');
    await sleep(200);
    const feedback = await evaluate("document.querySelector('.feedback')?.className || ''");
    assert(feedback.includes(wantCorrect ? 'feedback--correct' : 'feedback--wrong'), `feedback class mismatch for ${q.id}: ${feedback}`);
    return q;
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });

  const firstLoad = waitForEvent('Page.loadEventFired');
  await send('Page.navigate', { url: START });
  await firstLoad;
  await sleep(500);
  await waitUntil('!!window.TEACHER_EXAM', 'site data');
  log('01 home / data');
  assert((await hash()) === '#/home', 'site did not start on home');

  const meta = await evaluate('window.TEACHER_EXAM.meta');
  assert(meta.subjectCount === 3, `subjectCount ${meta.subjectCount}`);
  assert(meta.moduleCount === 17, `moduleCount ${meta.moduleCount}`);
  assert(meta.chapterCount === 70, `chapterCount ${meta.chapterCount}`);
  assert(meta.pointCount === 216, `pointCount ${meta.pointCount}`);
  assert(meta.questionCount === 245, `questionCount ${meta.questionCount}`);
  const expectedTypes = { '单选': 216, '材料分析': 6, '写作': 3, '辨析': 6, '简答': 6, '案例分析': 4, '教学设计': 4 };
  for (const [type, count] of Object.entries(expectedTypes)) {
    assert(meta.questionTypes[type] === count, `question type ${type}: expected ${count}, got ${meta.questionTypes[type]}`);
  }
  assert(meta.questionsBySubject['301'] === 65, '301 question total');
  assert(meta.questionsBySubject['302'] === 111, '302 question total');
  assert(meta.questionsBySubject['403'] === 69, '403 question total');

  const home = await evaluate(`({
    title: document.title,
    cards: document.querySelectorAll('.subject-card').length,
    facts: document.querySelector('.hero-facts')?.innerText || '',
    metrics: document.querySelectorAll('.metric').length,
    today: Boolean(document.querySelector('.today-card')),
    overflow: document.documentElement.scrollWidth > window.innerWidth
  })`);
  assert(home.title.includes('教资学练'), 'home title');
  assert(home.cards === 3, `home subject cards ${home.cards}`);
  assert(home.facts.includes('216') && home.facts.includes('245'), `home facts: ${home.facts}`);
  assert(home.metrics === 4, 'home metrics');
  assert(home.today, 'home daily card');
  assert(!home.overflow, 'home has horizontal overflow');

  log('02 knowledge');
  await goto('knowledge');
  let k = await evaluate(`({
    tabs: document.querySelectorAll('.subject-tab').length,
    code: document.querySelector('.subject-tab.is-active .subject-tab__code')?.textContent,
    modules: document.querySelectorAll('.module-btn').length,
    points: document.querySelectorAll('.point-row').length,
    detail: document.querySelector('.detail-title')?.textContent,
    count: document.querySelector('#knowledge-count')?.innerText || '',
    weightLabel: document.querySelector('.module-weight span')?.textContent,
    overflow: document.documentElement.scrollWidth > window.innerWidth
  })`);
  assert(k.tabs === 3, 'knowledge subject tabs');
  assert(k.code === '301', `knowledge initial code ${k.code}`);
  assert(k.modules === 5, `knowledge 301 modules ${k.modules}`);
  assert(k.points === 9, `knowledge 301 module 1 points ${k.points}`);
  assert(k.detail && k.detail.includes('素质教育'), `knowledge initial detail: ${k.detail}`);
  assert(k.count.includes('24 章节') && k.count.includes('59 考点'), `knowledge 301 count: ${k.count}`);
  assert(k.weightLabel === '大纲权重', `knowledge 301 weight label: ${k.weightLabel}`);
  assert(!k.overflow, 'knowledge has horizontal overflow');

  await click('[data-action="select-subject"][data-context="knowledge"][data-subject="k2"]');
  k = await evaluate(`({
    code: document.querySelector('.subject-tab.is-active .subject-tab__code')?.textContent,
    modules: document.querySelectorAll('.module-btn').length,
    points: document.querySelectorAll('.point-row').length,
    count: document.querySelector('#knowledge-count')?.innerText || ''
  })`);
  assert(k.code === '302' && k.modules === 8 && k.points === 16, `knowledge 302: ${JSON.stringify(k)}`);
  assert(k.count.includes('28 章节') && k.count.includes('96 考点'), `knowledge 302 count: ${k.count}`);

  await click('[data-action="select-subject"][data-context="knowledge"][data-subject="k3"]');
  k = await evaluate(`({
    code: document.querySelector('.subject-tab.is-active .subject-tab__code')?.textContent,
    modules: document.querySelectorAll('.module-btn').length,
    points: document.querySelectorAll('.point-row').length,
    count: document.querySelector('#knowledge-count')?.innerText || '',
    weightLabel: document.querySelector('.module-weight span')?.textContent
  })`);
  assert(k.code === '403' && k.modules === 4 && k.points === 24, `knowledge 403: ${JSON.stringify(k)}`);
  assert(k.count.includes('18 章节') && k.count.includes('61 考点'), `knowledge 403 count: ${k.count}`);
  assert(k.weightLabel === '涉及题型', `knowledge 403 weight label: ${k.weightLabel}`);

  await evaluate('document.querySelectorAll(".module-btn")[2].click(); true');
  await sleep(250);
  k = await evaluate(`({
    name: document.querySelector('.module-panel h2')?.textContent,
    points: document.querySelectorAll('.point-row').length,
    weight: document.querySelector('.module-weight strong')?.textContent
  })`);
  assert(k.name === '教学实施' && k.points === 13, `403 module 3: ${JSON.stringify(k)}`);
  assert(k.weight === '单选·案例', `403 module 3 weight: ${k.weight}`);

  await click('[data-action="select-subject"][data-context="knowledge"][data-subject="k1"]');
  await evaluate(`(() => {
    const input = document.querySelector('#knowledge-search');
    input.value = '素质教育';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await sleep(300);
  const searchState = await evaluate(`({
    results: document.querySelectorAll('.search-result').length,
    count: document.querySelector('#knowledge-count')?.innerText || '',
    input: document.querySelector('#knowledge-search')?.value
  })`);
  assert(searchState.results > 0, 'knowledge search returned no results');
  assert(searchState.count.includes('找到'), `knowledge search count: ${searchState.count}`);
  assert(searchState.input === '素质教育', `knowledge search input: ${searchState.input}`);
  await click('.search-result');
  await waitUntil('!!document.querySelector(".detail-title")', 'knowledge detail after search');
  assert((await evaluate('document.querySelector("#knowledge-search").value')) === '', 'search was not cleared after opening a result');

  await click('[data-action="toggle-mastered"]');
  assert((await text('[data-action="toggle-mastered"]')).includes('取消标记'), 'manual mastery did not switch to cancel');
  await click('[data-action="toggle-mastered"]');
  assert((await evaluate("document.querySelector('.detail-actions')?.innerText || ''")).includes('标记已掌握'), 'manual mastery cancel failed');

  await click('[data-action="status-filter"][data-status="mastered"]');
  assert((await text('#knowledge-content')).includes('当前筛选下没有考点') || (await text('#knowledge-content')).includes('没有可显示的考点'), 'empty mastered filter state');
  await click('[data-action="status-filter"][data-status="all"]');

  log('03 practice / filters');
  await goto('practice');
  let p = await evaluate(`({
    tabs: document.querySelectorAll('.subject-tab').length,
    code: document.querySelector('.subject-tab.is-active .subject-tab__code')?.textContent,
    total: document.querySelector('.builder-meta strong')?.textContent,
    chips: Object.fromEntries([...document.querySelectorAll('[data-action="select-type"]')].map((el) => [el.getAttribute('data-type'), el.querySelector('.chip__count')?.textContent])),
    overflow: document.documentElement.scrollWidth > window.innerWidth
  })`);
  assert(p.tabs === 3, 'practice subject tabs');
  assert(p.code === '301' && p.total === '65', `practice 301 initial: ${JSON.stringify(p)}`);
  assert(p.chips['全部'] === '65' && p.chips['单选'] === '59' && p.chips['材料分析'] === '3' && p.chips['写作'] === '3', `practice 301 chips: ${JSON.stringify(p.chips)}`);
  assert(!p.overflow, 'practice has horizontal overflow');

  await click('[data-action="select-subject"][data-context="practice"][data-subject="k2"]');
  p = await evaluate(`({ total: document.querySelector('.builder-meta strong')?.textContent, chips: Object.fromEntries([...document.querySelectorAll('[data-action="select-type"]')].map((el) => [el.getAttribute('data-type'), el.querySelector('.chip__count')?.textContent])) })`);
  assert(p.total === '111' && p.chips['单选'] === '96' && p.chips['辨析'] === '6' && p.chips['简答'] === '6' && p.chips['材料分析'] === '3', `practice 302: ${JSON.stringify(p)}`);

  await click('[data-action="select-subject"][data-context="practice"][data-subject="k3"]');
  p = await evaluate(`({ total: document.querySelector('.builder-meta strong')?.textContent, chips: Object.fromEntries([...document.querySelectorAll('[data-action="select-type"]')].map((el) => [el.getAttribute('data-type'), el.querySelector('.chip__count')?.textContent])) })`);
  assert(p.total === '69' && p.chips['单选'] === '61' && p.chips['案例分析'] === '4' && p.chips['教学设计'] === '4', `practice 403: ${JSON.stringify(p)}`);

  await click('[data-action="select-subject"][data-context="practice"][data-subject="k1"]');
  await click('[data-action="select-type"][data-type="单选"]');
  assert((await text('.builder-meta')).includes('59 道题'), 'practice 301 single filter count');
  await click('[data-action="start-practice"][data-mode="order"]');
  await waitUntil("document.querySelectorAll('.q-option').length === 4", 'session question');
  assert((await hash()) === '#/session', 'practice did not open session');

  const firstQ = await questionForCurrentStem();
  const wrongIndex = (firstQ.answer + 1) % 4;
  await click(`.q-option[data-index="${wrongIndex}"]`);
  await screenshot('session.png', 1100);
  await click('[data-action="submit-answer"]');
  await sleep(200);
  assert((await evaluate("document.querySelector('.feedback')?.className || ''")).includes('feedback--wrong'), 'first single-choice should be marked wrong');
  let saved = await evaluate("JSON.parse(localStorage.getItem('teacherExamStudy.v1'))");
  assert(saved && saved.wrong[firstQ.id], 'wrong question not stored');
  await click('[data-action="next-question"]');
  await waitUntil("document.querySelectorAll('.q-option').length === 4", 'second session question');
  const secondQ = await questionForCurrentStem();
  assert(secondQ.id !== firstQ.id, 'session did not advance to a different question');
  await answerCurrent(true);
  await click('[data-action="exit-session"]');
  await sleep(250);
  assert((await hash()) === '#/practice', 'exit session did not return to practice');

  log('04 wrong book / redo');
  await goto('wrong');
  let w = await evaluate(`({ cards: document.querySelectorAll('.wrong-card').length, text: document.body.innerText })`);
  assert(w.cards === 1, `wrong book should have 1 item, got ${w.cards}`);
  assert(w.text.includes(firstQ.id) || w.text.includes('·'), 'wrong book card content');
  await screenshot('wrong.png', 1100);
  await click('[data-action="select-wrong-filter"][data-filter="k3"]');
  assert((await evaluate("document.querySelectorAll('.wrong-card').length")) === 0, 'wrong book subject filter should be empty');
  await click('[data-action="select-wrong-filter"][data-filter="all"]');
  assert((await evaluate("document.querySelectorAll('.wrong-card').length")) === 1, 'wrong book filter back to all');
  await click('[data-action="start-wrong-question"]');
  await waitUntil("document.querySelectorAll('.q-option').length === 4", 'wrong-book session');
  await answerCurrent(true);
  await click('[data-action="next-question"]');
  await waitUntil("!!document.querySelector('.session-summary')", 'session summary');
  await screenshot('summary.png', 1000);
  await click('[data-action="session-return"]');
  await sleep(300);
  assert((await hash()) === '#/wrong', 'summary return did not go to wrong book');
  assert((await evaluate("document.querySelectorAll('.wrong-card').length")) === 0, 'correct redo did not remove wrong question');

  log('05 subjective / self-assessment');
  await goto('practice');
  await click('[data-action="select-subject"][data-context="practice"][data-subject="k1"]');
  await click('[data-action="select-type"][data-type="材料分析"]');
  await click('[data-action="start-practice"][data-mode="order"]');
  await waitUntil('!!document.querySelector("#answer-draft")', 'subjective question');
  await evaluate(`(() => { const el = document.querySelector('#answer-draft'); el.value = '先写自己的要点'; el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await click('[data-action="reveal-answer"]');
  await waitUntil('!!document.querySelector(".reference-box")', 'reference answer');
  assert((await evaluate("document.querySelectorAll('.reference-box li').length")) > 0, 'reference answer is empty');
  await click('[data-action="self-assess"][data-correct="true"]');
  await waitUntil('!!document.querySelector(".feedback--correct")', 'subjective self-assessment');
  await click('[data-action="next-question"]');
  await sleep(200);
  await click('[data-action="exit-session"]');
  await sleep(250);
  saved = await evaluate("JSON.parse(localStorage.getItem('teacherExamStudy.v1'))");
  assert(saved.attempts.length === 4, `attempt count after study: ${saved.attempts.length}`);
  assert(saved.lastResults[firstQ.id]?.correct === true, 'corrected wrong question should have correct last result');

  log('06 persistence across reload');
  await goto('stats');
  await screenshot('stats.png', 1300);
  await reload();
  await waitUntil("document.querySelectorAll('.stat-panel').length === 4", 'stats after reload');
  saved = await evaluate("JSON.parse(localStorage.getItem('teacherExamStudy.v1'))");
  assert(saved.attempts.length === 4, 'attempts did not persist across reload');
  assert(saved.attempts.length >= 4 && saved.lastResults[firstQ.id]?.correct === true, 'mastery state did not persist');

  log('07 export / reset / import');
  await goto('practice');
  await click('[data-action="open-settings"]');
  await waitUntil('!!document.querySelector("[role=dialog]")', 'settings modal');
  await evaluate(`(() => {
    window.__qaOrigCreateObjectURL = URL.createObjectURL;
    window.__qaOrigAnchorClick = HTMLAnchorElement.prototype.click;
    URL.createObjectURL = function (blob) { window.__qaBlob = blob; return window.__qaOrigCreateObjectURL(blob); };
    HTMLAnchorElement.prototype.click = function () { window.__qaDownloadName = this.download; };
    return true;
  })()`);
  await click('[data-action="export-data"]');
  const exported = await evaluate(`(async () => {
    const text = window.__qaBlob ? await window.__qaBlob.text() : '';
    return { text, name: window.__qaDownloadName || '' };
  })()`);
  await evaluate(`(() => {
    URL.createObjectURL = window.__qaOrigCreateObjectURL;
    HTMLAnchorElement.prototype.click = window.__qaOrigAnchorClick;
    return true;
  })()`);
  assert(exported.text && exported.name.endsWith('.json'), 'export failed');
  const exportedPayload = JSON.parse(exported.text);
  assert(exportedPayload.app === '教资学练' && exportedPayload.state.attempts.length === 4, 'export payload content');
  await evaluate('window.confirm = () => true; true');
  await click('[data-action="reset-data"]');
  await waitUntil("location.hash === '#/home'", 'home after reset');
  saved = await evaluate("JSON.parse(localStorage.getItem('teacherExamStudy.v1'))");
  assert(saved.attempts.length === 0 && Object.keys(saved.lastResults).length === 0, 'reset did not clear state');
  await click('[data-action="open-settings"]');
  await waitUntil('!!document.querySelector("#import-file")', 'import file input');
  await evaluate(`(() => {
    const payload = ${JSON.stringify(exported.text)};
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([payload], 'backup.json', { type: 'application/json' }));
    const input = document.querySelector('#import-file');
    input.files = dataTransfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  await waitUntil("(() => { const s = JSON.parse(localStorage.getItem('teacherExamStudy.v1')); return s && s.attempts.length === 4; })()", 'state import');

  log('08 desktop screenshots');
  await goto('home');
  await screenshot('home.png', 1200);
  await goto('knowledge');
  await click('[data-action="select-subject"][data-context="knowledge"][data-subject="k1"]');
  await click('[data-action="status-filter"][data-status="mastered"]');
  assert((await evaluate("document.querySelectorAll('.point-row').length")) > 0, 'mastered filter should show the studied point');
  await click('[data-action="status-filter"][data-status="all"]');
  await screenshot('knowledge.png', 1400);
  await goto('practice');
  await click('[data-action="select-subject"][data-context="practice"][data-subject="k1"]');
  await click('[data-action="select-type"][data-type="全部"]');
  await screenshot('practice.png', 1200);

  log('09 mobile');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await reload();
  await goto('home');
  let m = await evaluate(`({
    width: window.innerWidth,
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
    bottomNav: getComputedStyle(document.querySelector('.bottom-nav')).display,
    cards: document.querySelectorAll('.subject-card').length
  })`);
  assert(m.width === 390 && m.client === 390 && m.scroll === 390, `mobile home width: ${JSON.stringify(m)}`);
  assert(m.bottomNav !== 'none' && m.cards === 3, `mobile home nav/cards: ${JSON.stringify(m)}`);
  await screenshot('mobile-home.png', 844, 390, true);
  await goto('knowledge');
  m = await evaluate(`({ width: window.innerWidth, client: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth, modules: document.querySelectorAll('.module-btn').length, points: document.querySelectorAll('.point-row').length })`);
  if (!(m.width === 390 && m.client === 390 && m.scroll === 390)) {
    log('MOBILE OVERFLOW REPORT', JSON.stringify(await overflowReport(), null, 2));
  }
  assert(m.width === 390 && m.client === 390 && m.scroll === 390, `mobile knowledge width: ${JSON.stringify(m)}`);
  assert(m.modules === 5 && m.points === 9, `mobile knowledge content: ${JSON.stringify(m)}`);
  await screenshot('mobile-knowledge.png', 844, 390, true);
  await goto('practice');
  m = await evaluate(`({ width: window.innerWidth, client: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth })`);
  assert(m.width === 390 && m.client === 390 && m.scroll === 390, `mobile practice width: ${JSON.stringify(m)}`);
  await click('[data-action="select-type"][data-type="单选"]');
  await click('[data-action="start-practice"][data-mode="order"]');
  await waitUntil("document.querySelectorAll('.q-option').length === 4", 'mobile session');
  m = await evaluate(`({ width: window.innerWidth, client: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth })`);
  assert(m.width === 390 && m.client === 390 && m.scroll === 390, `mobile session width: ${JSON.stringify(m)}`);
  await screenshot('mobile-session.png', 844, 390, true);
  await click('[data-action="exit-session"]');

  log('10 lecture mode');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
  await goto('knowledge');
  await click('[data-action="select-subject"][data-context="knowledge"][data-subject="k1"]');
  await click('[data-action="select-module"][data-module="k1m1"]');
  assert((await evaluate("document.querySelectorAll('.mode-switch__item').length")) === 3, 'knowledge should expose three study modes');
  assert((await evaluate("document.querySelector('.mode-switch__item.is-active')?.getAttribute('href')")) === '#/knowledge', 'quick mode should be active on knowledge');
  await click('[data-action="select-point"][data-point="k1m1-c1-p1"]');
  assert((await evaluate("!!document.querySelector('.detail-actions a[href=\"#/lectures?lesson=k1m1-c1-p1\"]')")), 'every point should expose the lecture link');
  assert((await evaluate("!!document.querySelector('.module-guide-link[href=\"#/guides?module=k1m1\"]')")), 'module should expose the guide link');
  await click('[data-action="select-point"][data-point="k1m1-c1-p2"]');
  assert((await evaluate("!!document.querySelector('.detail-actions a[href^=\"#/lectures\"]')")), 'non-sample point should expose a lecture link too');
  await click('[data-action="select-point"][data-point="k1m1-c1-p1"]');
  await click('.mode-switch__item[href="#/lectures"]');
  await waitUntil("!!document.querySelector('.lecture-grid')", 'lecture index');
  assert((await hash()) === '#/lectures', 'mode switch did not open the lecture index');
  assert((await evaluate("document.querySelector('.mode-switch__item.is-active')?.getAttribute('href')")) === '#/lectures', 'lecture mode should be active on the index');
  assert((await evaluate("document.querySelectorAll('.lecture-card').length")) === 216, 'lecture index should have all 216 lectures');
  const lectureIndexText = await text('.lecture-grid');
  for (const code of ['301', '302', '403']) assert(lectureIndexText.includes(code), `lecture index missing ${code}`);
  await click('[data-action="select-catalog-subject"][data-context="lectures"][data-subject="k1"]');
  assert((await evaluate("document.querySelectorAll('.lecture-card').length")) === 59, 'lecture subject filter 301 should show 59 lectures');
  await setValue('#lecture-module', 'k1m1');
  assert((await evaluate("document.querySelectorAll('.lecture-card').length")) === 9, 'lecture module filter k1m1 should show 9 lectures');
  await click('[data-action="select-catalog-subject"][data-context="lectures"][data-subject="all"]');
  assert((await evaluate("document.querySelectorAll('.lecture-card').length")) === 216, 'lecture filter reset should restore 216 lectures');
  await screenshot('lecture-index.png', 1500);

  await click('.lecture-card[href="#/lectures?lesson=k1m1-c1-p1"]');
  await waitUntil("!!document.querySelector('.lecture-title')", '301 lecture');
  assert((await hash()) === '#/lectures?lesson=k1m1-c1-p1', 'lecture card did not open the 301 sample');
  assert((await text('.lecture-title')).includes('素质教育的基本内涵'), '301 lecture title');
  assert((await evaluate("document.querySelectorAll('.lecture-section').length")) === 7, 'lecture should render seven sections');
  assert((await evaluate("document.querySelectorAll('.lecture-toc__item').length")) === 8, 'lecture toc should have eight steps');
  assert((await evaluate("!!document.querySelector('.lecture-check[data-check=\"301-001\"]')")), '301 check question was not embedded');
  await screenshot('lecture-301.png', 1600);

  const beforeLectureCheck = await evaluate("localStorage.getItem('teacherExamStudy.v1')");
  const lectureCheckQuestion = await evaluate(`(() => {
    const el = document.querySelector('.lecture-check[data-check]');
    if (!el) return null;
    const q = window.TEACHER_EXAM.questions.find((item) => item.id === el.dataset.check);
    return q ? { id: q.id, answer: q.answer, options: q.options.length } : null;
  })()`);
  assert(lectureCheckQuestion && lectureCheckQuestion.options === 4, '301 check question not found');
  await click(`.lecture-check__option[data-index="${(lectureCheckQuestion.answer + 1) % 4}"]`);
  await click('[data-action="lecture-check-submit"]');
  await waitUntil("!!document.querySelector('.lecture-check__feedback.is-wrong')", 'lecture check wrong feedback');
  await click('[data-action="lecture-check-reset"]');
  await click(`.lecture-check__option[data-index="${lectureCheckQuestion.answer}"]`);
  await click('[data-action="lecture-check-submit"]');
  await waitUntil("!!document.querySelector('.lecture-check__feedback.is-correct')", 'lecture check correct feedback');
  assert((await evaluate("localStorage.getItem('teacherExamStudy.v1')")) === beforeLectureCheck, 'lecture check must not change the learning record');

  await evaluate('window.scrollTo(0, 0); true');
  await click('.lecture-toc__item[data-target="lecture-definition"]');
  await sleep(450);
  assert((await evaluate('window.scrollY')) > 100, 'lecture toc did not scroll to the section');

  await click('[data-action="open-lecture-point"]');
  await sleep(250);
  assert((await hash()) === '#/knowledge', 'open-lecture-point did not return to quick view');
  assert((await text('.detail-title')) === '素质教育的基本内涵', 'quick view did not open the lecture point');
  assert((await evaluate("!!document.querySelector('.detail-actions a[href=\"#/lectures?lesson=k1m1-c1-p1\"]')")), 'quick view link back to lecture missing');
  await click('.detail-actions a[href="#/lectures?lesson=k1m1-c1-p1"]');
  await waitUntil("!!document.querySelector('.lecture-title')", 'back to 301 lecture');
  assert((await hash()) === '#/lectures?lesson=k1m1-c1-p1', 'quick view link did not open the lecture');

  await click('[data-action="start-point-practice"]');
  await waitUntil("document.querySelectorAll('.q-option').length === 4", 'lecture point practice');
  assert((await hash()) === '#/session', 'lecture point practice did not open a session');
  await click('[data-action="exit-session"]');
  await sleep(250);
  assert((await hash()) === '#/lectures?lesson=k1m1-c1-p1', 'exiting lecture practice should return to the lecture');

  await goto('lectures');
  await click('.lecture-card[href="#/lectures?lesson=k2m4-c2-p2"]');
  await waitUntil("!!document.querySelector('.lecture-title')", '302 lecture');
  assert((await text('.lecture-title')) === '负强化不是惩罚', '302 lecture title');
  assert((await evaluate("!!document.querySelector('.lecture-check[data-check=\"302-043\"]')")), '302 check question was not embedded');
  await screenshot('lecture-302.png', 1600);

  await goto('lectures');
  await click('.lecture-card[href="#/lectures?lesson=k3m1-c1-p1"]');
  await waitUntil("!!document.querySelector('.lecture-title')", '403 lecture');
  assert((await text('.lecture-title')).includes('《诗经》'), '403 lecture title');
  assert((await evaluate("!!document.querySelector('.lecture-check[data-check=\"403-001\"]')")), '403 check question was not embedded');
  await screenshot('lecture-403.png', 1600);

  await goto('lectures');
  await click('.lecture-card[href="#/lectures?lesson=k1m1-c1-p1"]');
  await waitUntil("!!document.querySelector('.lecture-title')", '301 lecture for summary return');
  await click('[data-action="start-point-practice"]');
  await waitUntil("document.querySelectorAll('.q-option').length === 4", '301 lecture practice');
  await answerCurrent(true);
  await click('[data-action="next-question"]');
  await waitUntil("!!document.querySelector('.session-summary')", 'lecture session summary');
  assert((await text('[data-action="session-return"]')).includes('返回精讲'), 'session summary should label the lecture return');
  await click('[data-action="session-return"]');
  await waitUntil("!!document.querySelector('.lecture-title')", 'lecture after session summary');
  assert((await hash()) === '#/lectures?lesson=k1m1-c1-p1', 'session summary did not return to the lecture');

  log('11 module guides');
  await goto('knowledge');
  assert((await evaluate("document.querySelectorAll('.mode-switch__item').length")) === 3, 'knowledge should expose lecture and guide modes');
  await click('.mode-switch__item[href="#/guides"]');
  await waitUntil("!!document.querySelector('.guide-card')", 'guide index');
  assert((await hash()) === '#/guides', 'mode switch did not open the guide index');
  assert((await evaluate("document.querySelector('.mode-switch__item.is-active')?.getAttribute('href')")) === '#/guides', 'guide mode should be active on the guide index');
  assert((await evaluate("document.querySelectorAll('.guide-card').length")) === 17, 'guide index should have 17 guides');
  await click('[data-action="select-catalog-subject"][data-context="guides"][data-subject="k1"]');
  assert((await evaluate("document.querySelectorAll('.guide-card').length")) === 5, 'guide subject filter 301 should show 5 guides');
  await click('[data-action="select-catalog-subject"][data-context="guides"][data-subject="all"]');
  assert((await evaluate("document.querySelectorAll('.guide-card').length")) === 17, 'guide filter reset should restore 17 guides');
  await screenshot('guides.png', 1500);
  await click('.guide-card[href="#/guides?module=k2m4"]');
  await waitUntil("!!document.querySelector('.lecture-title')", '302 module 4 guide');
  assert((await hash()) === '#/guides?module=k2m4', 'guide card did not open module k2m4');
  assert((await text('.lecture-title')) === '中学生学习心理', 'guide title');
  assert((await evaluate("document.querySelectorAll('.lecture-section').length")) === 5, 'guide should render five content sections');
  assert((await evaluate("document.querySelectorAll('.lecture-toc__item').length")) === 6, 'guide toc should have six steps');
  assert((await evaluate("document.querySelectorAll('.guide-question').length")) === 3, 'guide should render three core questions');
  await screenshot('guide.png', 1600);
  await evaluate('window.scrollTo(0, 0); true');
  await click('[data-action="guide-scroll"][data-target="guide-exam"]');
  await sleep(450);
  assert((await evaluate('window.scrollY')) > 100, 'guide toc did not scroll to the section');
  await click('[data-action="open-guide-module"][data-module="k2m4"]');
  await sleep(250);
  assert((await hash()) === '#/knowledge', 'open-guide-module did not return to quick view');
  assert((await evaluate("document.querySelector('.module-btn.is-active')?.getAttribute('data-module')")) === 'k2m4', 'guide module link did not select module k2m4');

  await goto('guides?module=k2m4');
  await waitUntil("!!document.querySelector('.lecture-title')", '302 module 4 guide for practice');
  await click('[data-action="practice-module"][data-module="k2m4"]');
  await waitUntil("!!document.querySelector('.question-card')", 'guide module practice');
  assert((await hash()) === '#/session', 'guide practice did not open a session');
  await click('[data-action="exit-session"]');
  await sleep(250);
  assert((await hash()) === '#/guides?module=k2m4', 'exiting guide practice should return to the guide');

  log('12 mobile lecture and guides');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await reload();
  await goto('lectures');
  m = await evaluate(`({ width: window.innerWidth, client: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth, cards: document.querySelectorAll('.lecture-card').length })`);
  if (!(m.width === 390 && m.client === 390 && m.scroll === 390)) {
    log('MOBILE LECTURE OVERFLOW REPORT', JSON.stringify(await overflowReport(), null, 2));
  }
  assert(m.width === 390 && m.client === 390 && m.scroll === 390, `mobile lecture index width: ${JSON.stringify(m)}`);
  assert(m.cards === 216, `mobile lecture index cards: ${JSON.stringify(m)}`);
  await screenshot('mobile-lecture-index.png', 844, 390, true);
  await evaluate("location.hash = '#/lectures?lesson=k1m1-c1-p1'; true");
  await waitUntil("!!document.querySelector('.lecture-title')", 'mobile 301 lecture');
  m = await evaluate(`({ width: window.innerWidth, client: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth })`);
  assert(m.width === 390 && m.client === 390 && m.scroll === 390, `mobile lecture width: ${JSON.stringify(m)}`);
  await screenshot('mobile-lecture.png', 844, 390, true);

  await goto('guides');
  await waitUntil("!!document.querySelector('.guide-card')", 'mobile guide index');
  m = await evaluate(`({ width: window.innerWidth, client: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth, cards: document.querySelectorAll('.guide-card').length })`);
  if (!(m.width === 390 && m.client === 390 && m.scroll === 390)) {
    log('MOBILE GUIDE OVERFLOW REPORT', JSON.stringify(await overflowReport(), null, 2));
  }
  assert(m.width === 390 && m.client === 390 && m.scroll === 390, `mobile guide index width: ${JSON.stringify(m)}`);
  assert(m.cards === 17, `mobile guide index cards: ${JSON.stringify(m)}`);
  await screenshot('mobile-guides-index.png', 844, 390, true);
  await evaluate("location.hash = '#/guides?module=k2m4'; true");
  await waitUntil("!!document.querySelector('.lecture-title')", 'mobile guide detail');
  m = await evaluate(`({ width: window.innerWidth, client: document.documentElement.clientWidth, scroll: document.documentElement.scrollWidth })`);
  assert(m.width === 390 && m.client === 390 && m.scroll === 390, `mobile guide width: ${JSON.stringify(m)}`);
  await screenshot('mobile-guide.png', 844, 390, true);

  assert(errors.length === 0, `browser errors: ${errors.join(' | ')}`);
  log('QA PASSED');
  log(JSON.stringify({ subjects: 3, modules: 17, points: 216, questions: 245, lectures: 216, guides: 17, screenshots: OUT }, null, 2));
} finally {
  try { ws?.close(); } catch {}
  try { proc.kill(); } catch {}
  await sleep(400);
  try { rmSync(profile, { recursive: true, force: true }); } catch {}
}
