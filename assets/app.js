/* 教资学练 — static single-page app. No build step at runtime; data comes from assets/data.js. */
(function () {
  'use strict';

  const DATA = window.TEACHER_EXAM;
  const app = document.getElementById('app');
  if (!app || !DATA) {
    if (app) {
      app.innerHTML = '<div class="empty-state"><span class="empty-state__mark">!</span><h2>题库数据尚未载入</h2><p>请先运行 <code>python tools/build_site_data.py</code> 生成 assets/data.js，然后刷新页面。</p></div>';
    }
    return;
  }

  const SUBJECTS = DATA.subjects || [];
  const QUESTIONS = DATA.questions || [];
  const LECTURES = DATA.lectures || [];
  const MODULE_GUIDES = DATA.moduleGuides || [];
  const SUBJECT_BY_ID = Object.create(null);
  const SUBJECT_BY_CODE = Object.create(null);
  const QUESTION_BY_ID = Object.create(null);
  const QUESTIONS_BY_POINT = Object.create(null);
  const BASE_QUESTIONS_BY_POINT = Object.create(null);
  const QUESTIONS_BY_SUBJECT = Object.create(null);
  const QUESTIONS_BY_MODULE = Object.create(null);
  const POINT_META = Object.create(null);
  const POINTS_BY_SUBJECT = Object.create(null);
  const POINTS_BY_MODULE = Object.create(null);
  const LECTURE_BY_ID = Object.create(null);
  const LECTURE_BY_POINT = Object.create(null);
  const GUIDE_BY_MODULE = Object.create(null);
  const ALL_POINTS = [];

  const LECTURE_STEP_LABELS = {
    lead: '先记一句话',
    scene: '场景引入',
    definition: '定义拆解',
    examples: '例子与反例',
    contrast: '易混对比',
    memory: '记忆提示',
    exam: '考场用法',
    check: '即时检测'
  };

  const TYPE_ORDER = {
    '301': ['单选', '材料分析', '写作'],
    '302': ['单选', '辨析', '简答', '材料分析'],
    '403': ['单选', '案例分析', '教学设计']
  };

  // ---------------------------------------------------------------------------
  // Data indexes
  // ---------------------------------------------------------------------------
  for (const subject of SUBJECTS) {
    SUBJECT_BY_ID[subject.id] = subject;
    SUBJECT_BY_CODE[subject.code] = subject;
    POINTS_BY_SUBJECT[subject.id] = [];
    QUESTIONS_BY_SUBJECT[subject.code] = [];
    let subjectPointIndex = 0;
    (subject.modules || []).forEach(function (module, moduleIndex) {
      module._index = moduleIndex;
      POINTS_BY_MODULE[module.id] = [];
      module.chapters.forEach(function (chapter, chapterIndex) {
        chapter.chapterIndex = chapterIndex;
        chapter.points.forEach(function (point, pointIndex) {
          subjectPointIndex += 1;
          const meta = {
            subject: subject,
            module: module,
            chapter: chapter,
            point: point,
            subjectId: subject.id,
            moduleId: module.id,
            pointId: point.id,
            moduleIndex: moduleIndex,
            chapterIndex: chapterIndex,
            pointIndex: pointIndex,
            subjectPointIndex: subjectPointIndex
          };
          POINT_META[point.id] = meta;
          POINTS_BY_SUBJECT[subject.id].push(meta);
          POINTS_BY_MODULE[module.id].push(meta);
          ALL_POINTS.push(meta);
        });
      });
    });
    subject._pointCount = subjectPointIndex;
  }

  for (const question of QUESTIONS) {
    QUESTION_BY_ID[question.id] = question;
    const meta = POINT_META[question.pointId];
    if (!meta) continue;
    if (!QUESTIONS_BY_POINT[question.pointId]) QUESTIONS_BY_POINT[question.pointId] = [];
    QUESTIONS_BY_POINT[question.pointId].push(question);
    if (!QUESTIONS_BY_SUBJECT[question.subject]) QUESTIONS_BY_SUBJECT[question.subject] = [];
    QUESTIONS_BY_SUBJECT[question.subject].push(question);
    if (!QUESTIONS_BY_MODULE[meta.moduleId]) QUESTIONS_BY_MODULE[meta.moduleId] = [];
    QUESTIONS_BY_MODULE[meta.moduleId].push(question);
  }
  for (const pointId of Object.keys(QUESTIONS_BY_POINT)) {
    BASE_QUESTIONS_BY_POINT[pointId] = QUESTIONS_BY_POINT[pointId].filter(function (q) { return q.type === '单选'; });
  }
  for (const lecture of LECTURES) {
    if (!lecture || !lecture.id) continue;
    LECTURE_BY_ID[lecture.id] = lecture;
    if (lecture.pointId) LECTURE_BY_POINT[lecture.pointId] = lecture;
  }
  for (const guide of MODULE_GUIDES) {
    if (!guide || !guide.moduleId) continue;
    GUIDE_BY_MODULE[guide.moduleId] = guide;
  }

  const TOTAL_POINTS = ALL_POINTS.length;
  const TOTAL_QUESTIONS = QUESTIONS.length;

  // ---------------------------------------------------------------------------
  // Local state
  // ---------------------------------------------------------------------------
  const STORAGE_KEY = 'teacherExamStudy.v1';
  const MAX_ATTEMPTS = 6000;
  let storageWarningShown = false;

  function defaultState() {
    return {
      version: 1,
      lastResults: {},
      attempts: [],
      wrong: {},
      manualMastered: {},
      lastSubject: SUBJECTS[0] ? SUBJECTS[0].id : 'k1'
    };
  }

  function normalizeState(raw) {
    const base = defaultState();
    const source = raw && typeof raw === 'object' && raw.state && typeof raw.state === 'object' ? raw.state : raw;
    if (!source || typeof source !== 'object') return base;

    if (source.lastResults && typeof source.lastResults === 'object') {
      for (const [id, result] of Object.entries(source.lastResults)) {
        if (!QUESTION_BY_ID[id] || !result || typeof result !== 'object') continue;
        base.lastResults[id] = { correct: Boolean(result.correct), ts: Number(result.ts) || 0 };
      }
    }

    if (source.wrong) {
      const entries = Array.isArray(source.wrong) ? source.wrong.map(function (id) { return [id, {}]; }) : Object.entries(source.wrong);
      for (const [id, value] of entries) {
        if (!QUESTION_BY_ID[id]) continue;
        const item = value && typeof value === 'object' ? value : {};
        base.wrong[id] = { ts: Number(item.ts) || 0, count: Number(item.count) || 1 };
      }
    }

    if (Array.isArray(source.attempts)) {
      base.attempts = source.attempts
        .filter(function (item) { return item && QUESTION_BY_ID[item.id] && typeof item.correct === 'boolean'; })
        .map(function (item) { return { id: item.id, correct: item.correct, ts: Number(item.ts) || 0 }; })
        .slice(-MAX_ATTEMPTS);
    }

    if (source.manualMastered && typeof source.manualMastered === 'object') {
      for (const id of Object.keys(source.manualMastered)) {
        if (POINT_META[id] && source.manualMastered[id]) base.manualMastered[id] = true;
      }
    }

    if (source.lastSubject && SUBJECT_BY_ID[source.lastSubject]) base.lastSubject = source.lastSubject;
    return base;
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? normalizeState(JSON.parse(raw)) : defaultState();
    } catch (error) {
      return defaultState();
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (error) {
      if (!storageWarningShown) {
        storageWarningShown = true;
        toast('当前浏览器无法保存本地记录，刷新后进度可能丢失');
      }
    }
  }

  let state = loadState();

  const ui = {
    knowledge: { subjectId: null, moduleId: null, pointId: null, search: '', status: 'all' },
    practice: { subjectId: null, moduleId: 'all', type: '全部' },
    wrong: { filter: 'all' },
    lectures: { lessonId: null, selected: null, submitted: false, subjectId: 'all', moduleId: 'all' },
    guides: { subjectId: 'all' }
  };
  let session = null;
  let currentRoute = 'home';
  let modalOpen = false;
  let lastFocusedElement = null;

  // ---------------------------------------------------------------------------
  // Small utilities
  // ---------------------------------------------------------------------------
  const ESCAPE_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) { return ESCAPE_MAP[ch]; });
  }
  function pad(value, length) {
    length = length || 2;
    return String(value).padStart(length, '0');
  }
  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }
  function percent(part, total) {
    return total ? Math.round((part / total) * 100) : 0;
  }
  function shuffle(list) {
    const arr = list.slice();
    for (let i = arr.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      const temp = arr[i]; arr[i] = arr[j]; arr[j] = temp;
    }
    return arr;
  }
  function truncate(text, length) {
    const value = String(text == null ? '' : text);
    return value.length > length ? value.slice(0, length) + '…' : value;
  }
  function localDateKey(date) {
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
  }
  function formatTime(ts) {
    const date = new Date(ts);
    return (date.getMonth() + 1) + '月' + date.getDate() + '日 ' + pad(date.getHours()) + ':' + pad(date.getMinutes());
  }
  function formatRelative(ts) {
    const diff = Date.now() - ts;
    if (diff < 60 * 1000) return '刚刚';
    if (diff < 60 * 60 * 1000) return Math.floor(diff / 60000) + ' 分钟前';
    if (diff < 24 * 60 * 60 * 1000) return Math.floor(diff / 3600000) + ' 小时前';
    return (new Date(ts).getMonth() + 1) + '月' + new Date(ts).getDate() + '日';
  }
  function hashString(text) {
    let hash = 0;
    for (let i = 0; i < text.length; i += 1) hash = ((hash * 31) + text.charCodeAt(i)) >>> 0;
    return hash;
  }

  // ---------------------------------------------------------------------------
  // Progress helpers
  // ---------------------------------------------------------------------------
  function getSubject(subjectId) {
    return SUBJECT_BY_ID[subjectId] || SUBJECTS[0] || null;
  }
  function subjectPointMetas(subjectId) {
    return POINTS_BY_SUBJECT[subjectId] || [];
  }
  function baseQuestionsForPoint(pointId) {
    return BASE_QUESTIONS_BY_POINT[pointId] || [];
  }
  function pointIsMastered(pointId) {
    const questions = QUESTIONS_BY_POINT[pointId] || [];
    if (questions.some(function (q) { return Boolean(state.wrong[q.id]); })) return false;
    if (state.manualMastered[pointId]) return true;
    const base = baseQuestionsForPoint(pointId);
    return base.length > 0 && base.every(function (q) { return Boolean(state.lastResults[q.id] && state.lastResults[q.id].correct); });
  }
  function pointStatus(pointId) {
    if (pointIsMastered(pointId)) return 'mastered';
    const questions = QUESTIONS_BY_POINT[pointId] || [];
    const hasActivity = questions.some(function (q) { return Boolean(state.lastResults[q.id] || state.wrong[q.id]); });
    return hasActivity ? 'learning' : 'new';
  }
  function statusLabel(status) {
    return status === 'mastered' ? '已掌握' : status === 'learning' ? '待巩固' : '未学';
  }
  function statusDot(status) {
    return '<span class="status-dot is-' + status + '" aria-hidden="true"></span>';
  }
  function reqClass(req) {
    if (req === '了解') return 'req--know';
    if (req === '理解') return 'req--understand';
    if (req === '掌握') return 'req--master';
    return 'req--apply';
  }
  function subjectProgress(subject) {
    const metas = subjectPointMetas(subject.id);
    const pointTotal = metas.length;
    const mastered = metas.filter(function (meta) { return pointIsMastered(meta.pointId); }).length;
    const questions = QUESTIONS_BY_SUBJECT[subject.code] || [];
    const attempted = questions.filter(function (q) { return Boolean(state.lastResults[q.id]); }).length;
    const wrong = questions.filter(function (q) { return Boolean(state.wrong[q.id]); }).length;
    const attempts = state.attempts.filter(function (attempt) {
      const q = QUESTION_BY_ID[attempt.id];
      return q && q.subject === subject.code;
    });
    const correct = attempts.filter(function (attempt) { return attempt.correct; }).length;
    return {
      pointTotal: pointTotal,
      mastered: mastered,
      questionTotal: questions.length,
      attempted: attempted,
      wrong: wrong,
      attempts: attempts.length,
      accuracy: attempts.length ? Math.round((correct / attempts.length) * 100) : 0
    };
  }
  function globalStats() {
    const mastered = ALL_POINTS.filter(function (meta) { return pointIsMastered(meta.pointId); }).length;
    const attempted = Object.keys(state.lastResults).length;
    const attempts = state.attempts.length;
    const correct = state.attempts.filter(function (attempt) { return attempt.correct; }).length;
    const wrong = Object.keys(state.wrong).filter(function (id) { return Boolean(QUESTION_BY_ID[id]); }).length;
    return {
      mastered: mastered,
      attempted: attempted,
      attempts: attempts,
      correct: correct,
      wrong: wrong,
      accuracy: attempts ? Math.round((correct / attempts) * 100) : 0
    };
  }
  function progressBar(value, extraClass) {
    return '<div class="progress-bar ' + (extraClass || '') + '"><span style="width:' + clamp(value, 0, 100) + '%"></span></div>';
  }

  // ---------------------------------------------------------------------------
  // Selection helpers
  // ---------------------------------------------------------------------------
  function setLastSubject(subjectId) {
    if (!SUBJECT_BY_ID[subjectId]) return;
    state.lastSubject = subjectId;
    saveState();
  }
  function resetKnowledgeSelection() {
    const subject = getSubject(ui.knowledge.subjectId);
    if (!subject) return;
    ui.knowledge.subjectId = subject.id;
    ui.knowledge.moduleId = subject.modules[0] ? subject.modules[0].id : null;
    const first = subjectPointMetas(subject.id)[0];
    ui.knowledge.pointId = first ? first.pointId : null;
  }
  function visiblePointMetas(subjectId, status) {
    const metas = subjectPointMetas(subjectId);
    if (!status || status === 'all') return metas;
    return metas.filter(function (meta) { return pointStatus(meta.pointId) === status; });
  }
  function syncKnowledgeToStatus() {
    const subject = getSubject(ui.knowledge.subjectId);
    if (!subject) return;
    ui.knowledge.subjectId = subject.id;
    const visible = visiblePointMetas(subject.id, ui.knowledge.status);
    const current = ui.knowledge.pointId ? POINT_META[ui.knowledge.pointId] : null;
    if (current && current.subjectId === subject.id && visible.some(function (meta) { return meta.pointId === current.pointId; })) {
      ui.knowledge.moduleId = current.moduleId;
      return;
    }
    const inModule = visible.find(function (meta) { return meta.moduleId === ui.knowledge.moduleId; });
    const next = inModule || visible[0] || null;
    if (next) {
      ui.knowledge.moduleId = next.moduleId;
      ui.knowledge.pointId = next.pointId;
    } else {
      ui.knowledge.pointId = null;
      if (!subject.modules.some(function (module) { return module.id === ui.knowledge.moduleId; })) {
        ui.knowledge.moduleId = subject.modules[0] ? subject.modules[0].id : null;
      }
    }
  }
  function setKnowledgeSubject(subjectId) {
    if (!SUBJECT_BY_ID[subjectId]) return;
    ui.knowledge.subjectId = subjectId;
    ui.knowledge.search = '';
    ui.knowledge.status = 'all';
    resetKnowledgeSelection();
    setLastSubject(subjectId);
  }
  function setPracticeSubject(subjectId) {
    if (!SUBJECT_BY_ID[subjectId]) return;
    ui.practice.subjectId = subjectId;
    ui.practice.moduleId = 'all';
    ui.practice.type = '全部';
    setLastSubject(subjectId);
  }
  function ensurePracticeSelection() {
    const subject = getSubject(ui.practice.subjectId);
    if (!subject) return;
    ui.practice.subjectId = subject.id;
    if (ui.practice.moduleId !== 'all' && !subject.modules.some(function (module) { return module.id === ui.practice.moduleId; })) {
      ui.practice.moduleId = 'all';
    }
    const allowed = TYPE_ORDER[subject.code] || [];
    if (ui.practice.type !== '全部' && !allowed.includes(ui.practice.type)) ui.practice.type = '全部';
  }

  // ---------------------------------------------------------------------------
  // Common HTML components
  // ---------------------------------------------------------------------------
  function subjectTabs(activeId, context) {
    return '<div class="subject-tabs" role="group" aria-label="选择科目">' + SUBJECTS.map(function (subject) {
      const active = subject.id === activeId;
      return '<button class="subject-tab' + (active ? ' is-active' : '') + '" type="button" role="tab" aria-pressed="' + active + '" data-action="select-subject" data-context="' + context + '" data-subject="' + esc(subject.id) + '">' +
        '<span class="subject-tab__code">' + esc(subject.code) + '</span>' +
        '<span class="subject-tab__text"><strong>' + esc(subject.short + ' · ' + subject.name) + '</strong><small>' + subject._pointCount + ' 个考点 · ' + subject.modules.length + ' 个模块</small></span>' +
        '</button>';
    }).join('') + '</div>';
  }

  function questionTypesLabel(types) {
    return (types || []).map(function (type) { return '<span class="tag">' + esc(type) + '</span>'; }).join('');
  }

  function pageHead(eyebrow, title, desc) {
    return '<section class="page-head"><p class="eyebrow">' + eyebrow + '</p><h1 class="page-title">' + title + '</h1>' + (desc ? '<p class="page-desc">' + desc + '</p>' : '') + '</section>';
  }

  function emptyState(mark, title, desc, actionHtml) {
    return '<div class="empty-state"><span class="empty-state__mark">' + mark + '</span><h2>' + title + '</h2><p>' + desc + '</p>' + (actionHtml || '') + '</div>';
  }

  function subjectCard(subject) {
    const progress = subjectProgress(subject);
    const isLast = state.lastSubject === subject.id;
    return '<article class="subject-card card' + (isLast ? ' is-last' : '') + '">' +
      '<div class="subject-card__head">' +
        '<div class="subject-card__code">' + esc(subject.code) + '<small>' + esc(subject.short) + ' · 高中</small></div>' +
        '<span class="subject-card__tag">' + subject.modules.length + ' 个模块</span>' +
      '</div>' +
      '<h3 class="subject-card__title">' + esc(subject.name) + '</h3>' +
      '<p class="subject-card__desc">' + esc(subject.description || '') + '</p>' +
      '<div class="subject-card__stats">' +
        '<div class="subject-card__stat"><strong>' + progress.pointTotal + '</strong><span>考点</span></div>' +
        '<div class="subject-card__stat"><strong>' + progress.questionTotal + '</strong><span>练习题</span></div>' +
        '<div class="subject-card__stat"><strong>' + progress.mastered + '</strong><span>已掌握</span></div>' +
      '</div>' +
      '<div class="subject-card__progress">' +
        '<div class="subject-card__progress-row"><span>知识掌握</span><span>' + percent(progress.mastered, progress.pointTotal) + '%</span></div>' +
        progressBar(percent(progress.mastered, progress.pointTotal), 'progress-bar--green') +
      '</div>' +
      '<div class="subject-card__actions">' +
        '<button class="btn btn--ghost btn--sm" type="button" data-action="go-subject" data-view="knowledge" data-subject="' + esc(subject.id) + '">看知识树</button>' +
        '<button class="btn btn--primary btn--sm" type="button" data-action="go-subject" data-view="practice" data-subject="' + esc(subject.id) + '">去刷题</button>' +
      '</div>' +
      '<div class="subject-card__foot"><span>已做 ' + progress.attempted + ' / ' + progress.questionTotal + ' 题</span><span>错题 ' + progress.wrong + ' 题</span></div>' +
    '</article>';
  }

  function dailyQuestion() {
    if (!QUESTIONS.length) return null;
    const key = localDateKey(new Date());
    return QUESTIONS[hashString(key) % QUESTIONS.length];
  }

  // ---------------------------------------------------------------------------
  // Home
  // ---------------------------------------------------------------------------
  function viewHome() {
    const stats = globalStats();
    const today = dailyQuestion();
    const todayMeta = today ? POINT_META[today.pointId] : null;
    const todaySubject = today ? SUBJECT_BY_CODE[today.subject] : null;
    const todayCard = today ? (
      '<aside class="today-card">' +
        '<div class="today-card__top"><span class="today-card__kicker">DAILY PRACTICE<br>今日一题</span><span class="today-card__seal" aria-hidden="true">练</span></div>' +
        '<div class="today-card__body">' +
          '<div class="today-card__code">' + esc(today.subject) + ' · ' + esc(todaySubject ? todaySubject.name : '') + '</div>' +
          '<h2 class="today-card__title">' + esc(todayMeta ? todayMeta.point.name : '今日练习') + '</h2>' +
          '<p class="today-card__desc">' + esc(today.stem) + '</p>' +
        '</div>' +
        '<div class="today-card__meta"><span class="tag">' + esc(today.type) + '</span><span class="tag">' + esc(today.difficulty) + '</span><span class="tag">' + esc(todayMeta ? todayMeta.chapter.name : '') + '</span></div>' +
        '<p class="today-card__note">每日一题 · 不必追求速度，先把这一题想明白。</p>' +
        '<div class="today-card__actions"><button class="btn btn--cream btn--sm" type="button" data-action="start-today">开始今日一题</button><a class="btn btn--ghost btn--sm" href="#/knowledge">看考点</a></div>' +
      '</aside>'
    ) : '';

    const recent = state.attempts.slice().sort(function (a, b) { return b.ts - a.ts; }).slice(0, 5);
    const recentHtml = recent.length ? recent.map(function (attempt) {
      const q = QUESTION_BY_ID[attempt.id];
      if (!q) return '';
      const meta = POINT_META[q.pointId];
      const subject = SUBJECT_BY_CODE[q.subject];
      return '<div class="recent-item">' +
        '<span class="recent-item__mark' + (attempt.correct ? '' : ' is-wrong') + '">' + (attempt.correct ? '对' : '错') + '</span>' +
        '<div class="recent-item__body"><strong>' + esc(meta ? meta.point.name : q.stem) + '</strong><span>' + esc((subject ? subject.code : q.subject) + ' · ' + q.type + ' · ' + (meta ? meta.module.name : '')) + '</span></div>' +
        '<span class="recent-item__time">' + esc(formatRelative(attempt.ts)) + '</span>' +
      '</div>';
    }).join('') : '<div class="empty-state"><span class="empty-state__mark">起</span><h2>还没有练习记录</h2><p>从今天的一题开始。做完后，这里会留下你的学习轨迹。</p><a class="btn btn--primary btn--sm" href="#/practice">去刷第一题</a></div>';

    return '<div class="home-hero">' +
      '<div class="home-hero__copy">' +
        '<p class="eyebrow">高中教资 · 学练闭环</p>' +
        '<h1>把知识树，<br><em>变成今天能做对的一题。</em></h1>' +
        '<p class="home-hero__lead">围绕科一、科二、科三的官方大纲，把 ' + TOTAL_POINTS + ' 个考点接到逐点精讲、模块导读、分题型练习、错题本与掌握度上。先学清楚，再练明白，最后用数据决定下一步。</p>' +
        '<div class="hero-actions">' +
          '<a class="btn btn--primary" href="#/practice">开始刷题</a>' +
          '<a class="btn btn--ghost" href="#/knowledge">看知识体系</a>' +
          '<a class="btn btn--ghost" href="#/lectures">看精讲</a>' +
        '</div>' +
        '<ul class="hero-facts">' +
          '<li><strong>' + SUBJECTS.length + '</strong><span>门科目</span></li>' +
          '<li><strong>' + DATA.meta.moduleCount + '</strong><span>个模块</span></li>' +
          '<li><strong>' + TOTAL_POINTS + '</strong><span>个考点</span></li>' +
          '<li><strong>' + TOTAL_QUESTIONS + '</strong><span>道练习</span></li>' +
        '</ul>' +
      '</div>' +
      todayCard +
    '</div>' +
    '<section class="metrics-grid" aria-label="学习概览">' +
      '<div class="metric card"><div class="metric__value">' + stats.mastered + '<small>/ ' + TOTAL_POINTS + '</small></div><div class="metric__label">已掌握考点</div><p class="metric__note">以对应单选答对为准</p></div>' +
      '<div class="metric card"><div class="metric__value">' + stats.attempted + '<small>/ ' + TOTAL_QUESTIONS + '</small></div><div class="metric__label">做过的题</div><p class="metric__note">共作答 ' + stats.attempts + ' 次</p></div>' +
      '<div class="metric card"><div class="metric__value">' + stats.accuracy + '<small>%</small></div><div class="metric__label">累计正确率</div><p class="metric__note">按全部作答次数计算</p></div>' +
      '<div class="metric card"><div class="metric__value">' + stats.wrong + '<small>题</small></div><div class="metric__label">错题本</div><p class="metric__note">答对后自动移出</p></div>' +
    '</section>' +
    '<div class="section-head"><div><h2 class="section-title">三门科目，一条学习路径</h2><p class="section-desc">科目一 301、科目二 302、科目三 403。每一科都从知识树、题型练习到错题复盘连成一条线。</p></div><a class="section-link" href="#/knowledge">打开完整知识体系</a></div>' +
    '<div class="subject-grid">' + SUBJECTS.map(subjectCard).join('') + '</div>' +
    '<section class="loop-panel">' +
      '<div class="loop-panel__head"><div><p class="eyebrow">THE STUDY LOOP</p><h2>不是把题刷完，而是让每一道错题都有去处。</h2><p class="section-desc">学、练、测、评、补，五步循环。所有动作都会汇成你的掌握度和错题本。</p></div><a class="btn btn--cream btn--sm" href="#/stats">看学习数据</a></div>' +
      '<div class="loop-steps">' +
        '<div class="loop-step"><div class="loop-step__num">STEP 01</div><h3 class="loop-step__title">学</h3><p class="loop-step__desc">先看模块导读，再读考点精讲或核心要点，建立准确的第一印象。</p></div>' +
        '<div class="loop-step"><div class="loop-step__num">STEP 02</div><h3 class="loop-step__title">练</h3><p class="loop-step__desc">按科目、模块、题型选题，单选与主观题都动笔。</p></div>' +
        '<div class="loop-step"><div class="loop-step__num">STEP 03</div><h3 class="loop-step__title">测</h3><p class="loop-step__desc">随机抽题、只练未做，检查自己是“记住了”还是“会用了”。</p></div>' +
        '<div class="loop-step"><div class="loop-step__num">STEP 04</div><h3 class="loop-step__title">评</h3><p class="loop-step__desc">看正确率、模块进度和错题分布，找到真正丢分的地方。</p></div>' +
        '<div class="loop-step"><div class="loop-step__num">STEP 05</div><h3 class="loop-step__title">补</h3><p class="loop-step__desc">错题回到考点重学，隔天再做，直到答对移出。</p></div>' +
      '</div>' +
    '</section>' +
    '<div class="section-head"><div><h2 class="section-title">最近练习</h2><p class="section-desc">只记最近几次，不制造焦虑。重要的是下一步。</p></div><a class="section-link" href="#/wrong">去错题本</a></div>' +
    '<div class="card recent-list">' + recentHtml + '</div>';
  }

  // ---------------------------------------------------------------------------
  // Knowledge
  // ---------------------------------------------------------------------------
  function knowledgeCountText() {
    const subject = getSubject(ui.knowledge.subjectId);
    if (!subject) return '';
    const query = ui.knowledge.search.trim();
    if (query) {
      const matches = searchKnowledgeMetas(subject);
      return '找到 ' + matches.length + ' 个考点';
    }
    if (ui.knowledge.status !== 'all') {
      const total = visiblePointMetas(subject.id, ui.knowledge.status).length;
      return '筛选：' + statusLabel(ui.knowledge.status) + ' · ' + total + ' 个考点';
    }
    const chapterCount = subject.modules.reduce(function (sum, module) { return sum + module.chapters.length; }, 0);
    return subject.code + ' · ' + subject.modules.length + ' 模块 / ' + chapterCount + ' 章节 / ' + subject._pointCount + ' 考点';
  }

  function searchKnowledgeMetas(subject) {
    const query = ui.knowledge.search.trim().toLowerCase();
    if (!query) return [];
    let metas = subjectPointMetas(subject.id);
    if (ui.knowledge.status !== 'all') {
      metas = metas.filter(function (meta) { return pointStatus(meta.pointId) === ui.knowledge.status; });
    }
    return metas.filter(function (meta) {
      const point = meta.point;
      const haystack = [point.name, meta.chapter.name, meta.module.name, point.tip || ''].concat(point.core || []).join('\n').toLowerCase();
      return haystack.includes(query);
    });
  }
  function searchSnippet(meta) {
    const query = ui.knowledge.search.trim().toLowerCase();
    const lines = meta.point.core || [];
    const hit = lines.find(function (line) { return String(line).toLowerCase().includes(query); }) || lines[0] || meta.point.tip || '';
    return truncate(hit, 130);
  }

  function moduleNavHtml(subject) {
    return '<aside class="module-nav card" aria-label="模块导航">' +
      '<div class="panel-head"><strong>模块导航</strong><span class="panel-head__meta">' + esc(subject.code + ' · ' + subject.modules.length + ' 个模块') + '</span></div>' +
      '<div class="module-list">' + subject.modules.map(function (module) {
        const visible = (POINTS_BY_MODULE[module.id] || []).filter(function (meta) {
          return ui.knowledge.status === 'all' || pointStatus(meta.pointId) === ui.knowledge.status;
        });
        const active = ui.knowledge.moduleId === module.id;
        const chapterCount = module.chapters.filter(function (chapter) {
          return chapter.points.some(function (point) {
            return ui.knowledge.status === 'all' || pointStatus(point.id) === ui.knowledge.status;
          });
        }).length;
        return '<button class="module-btn' + (active ? ' is-active' : '') + (visible.length === 0 ? ' is-empty' : '') + '" type="button" data-action="select-module" data-module="' + esc(module.id) + '">' +
          '<span class="module-btn__index">' + pad(module._index + 1) + '</span>' +
          '<span class="module-btn__body"><strong>' + esc(module.name) + '</strong><small>' + chapterCount + ' 章 · ' + visible.length + ' 点</small></span>' +
          '<span class="module-btn__badge">' + esc(module.weight || (subject.weightLabel || '大纲权重')) + '</span>' +
        '</button>';
      }).join('') + '</div>' +
    '</aside>';
  }

  function moduleGuideLinkHtml(module) {
    const guide = module ? GUIDE_BY_MODULE[module.id] : null;
    if (!guide) return '';
    return '<a class="module-guide-link" href="#/guides?module=' + encodeURIComponent(guide.id) + '">看模块导读 →</a>';
  }

  function detailPanelHtml(meta) {
    if (!meta) {
      return '<aside class="detail-panel card" id="detail-panel"><p class="detail-kicker">考点详情</p><p class="detail-crumb">当前筛选</p><h2 class="detail-title">没有可显示的考点</h2><ul class="core-list"><li>可以切换状态筛选，或清空搜索关键词后再试。</li></ul><div class="detail-actions"><button class="btn btn--ghost btn--sm" type="button" data-action="reset-knowledge-filters">重置筛选</button></div></aside>';
    }
    const point = meta.point;
    const subject = meta.subject;
    const questions = QUESTIONS_BY_POINT[meta.pointId] || [];
    const base = BASE_QUESTIONS_BY_POINT[meta.pointId] || [];
    const lecture = LECTURE_BY_POINT[meta.pointId] || null;
    const mastered = pointIsMastered(meta.pointId);
    const status = pointStatus(meta.pointId);
    let masteryControl;
    if (state.manualMastered[meta.pointId]) {
      masteryControl = '<button class="btn btn--ghost btn--sm" type="button" data-action="toggle-mastered" data-point="' + esc(meta.pointId) + '">取消标记</button>';
    } else if (mastered) {
      masteryControl = '<span class="btn btn--ghost btn--sm" aria-disabled="true" style="opacity:.72">单选已掌握</span>';
    } else {
      masteryControl = '<button class="btn btn--ghost btn--sm" type="button" data-action="toggle-mastered" data-point="' + esc(meta.pointId) + '">标记已掌握</button>';
    }
    return '<aside class="detail-panel card" id="detail-panel">' +
      '<p class="detail-kicker">考点详情 ' + esc(subject.code) + ' / ' + pad(meta.subjectPointIndex) + '</p>' +
      '<p class="detail-crumb">' + esc(meta.module.name + ' / ' + meta.chapter.name) + '</p>' +
      '<h2 class="detail-title">' + esc(point.name) + '</h2>' +
      '<div class="detail-tags"><span class="req ' + reqClass(point.req) + '">要求 · ' + esc(point.req) + '</span>' + questionTypesLabel(point.types) + '</div>' +
      '<h4>核心要点</h4>' +
      '<ul class="core-list">' + (point.core || []).map(function (line) { return '<li>' + esc(line) + '</li>'; }).join('') + '</ul>' +
      '<div class="tip-box"><span>命题提示</span><p>' + esc(point.tip || '') + '</p></div>' +
      '<div class="detail-actions">' +
        '<button class="btn btn--coral btn--sm" type="button" data-action="start-point-practice" data-point="' + esc(meta.pointId) + '"' + (questions.length ? '' : ' disabled') + '>练这个考点' + (questions.length ? '（' + questions.length + ' 题）' : '') + '</button>' +
        (lecture ? '<a class="btn btn--ghost btn--sm" href="#/lectures?lesson=' + encodeURIComponent(lecture.id) + '">看精讲</a>' : '') +
        masteryControl +
      '</div>' +
      '<div class="detail-foot"><span>' + statusDot(status) + ' ' + statusLabel(status) + '</span><span>' + questions.length + ' 道题 · 含 ' + base.length + ' 道单选</span></div>' +
    '</aside>';
  }

  function modulePanelHtml(subject, module) {
    const visibleMetas = (POINTS_BY_MODULE[module.id] || []).filter(function (meta) {
      return ui.knowledge.status === 'all' || pointStatus(meta.pointId) === ui.knowledge.status;
    });
    if (!visibleMetas.length) {
      return '<section class="module-panel card">' +
        '<div class="module-panel__head"><div><p class="kicker">MODULE ' + pad(module._index + 1) + ' / ' + pad(subject.modules.length) + '</p><h2>' + esc(module.name) + '</h2><p class="module-intent">' + esc(module.intent || '') + '</p>' + moduleGuideLinkHtml(module) + '</div>' +
        '<div class="module-weight"><span>' + esc(subject.weightLabel || '大纲权重') + '</span><strong>' + esc(module.weight || '—') + '</strong></div></div>' +
        '<div class="empty-state"><span class="empty-state__mark">筛</span><h2>这一模块暂时没有匹配的考点</h2><p>换一个状态筛选，或在左上角搜索框里找找看。</p><button class="btn btn--ghost btn--sm" type="button" data-action="reset-knowledge-filters">查看全部考点</button></div>' +
      '</section>';
    }
    const chapters = module.chapters.map(function (chapter) {
      const points = chapter.points.filter(function (point) {
        return ui.knowledge.status === 'all' || pointStatus(point.id) === ui.knowledge.status;
      });
      if (!points.length) return '';
      return '<div class="chapter">' +
        '<div class="chapter__head"><span class="chapter__num">' + pad((POINT_META[points[0].id] || {}).chapterIndex + 1) + '</span><h3 class="chapter__title">' + esc(chapter.name) + '</h3><span class="chapter__count">' + points.length + ' 个考点</span></div>' +
        '<div class="point-list">' + points.map(function (point) {
          const meta = POINT_META[point.id];
          const active = ui.knowledge.pointId === point.id;
          const status = pointStatus(point.id);
          return '<button class="point-row' + (active ? ' is-active' : '') + '" type="button" data-action="select-point" data-point="' + esc(point.id) + '">' +
            '<span class="point-row__num">' + pad(meta.subjectPointIndex) + '</span>' +
            '<span class="point-row__body"><strong>' + esc(point.name) + '</strong><small>' + esc((point.types || []).join(' · ')) + '</small></span>' +
            '<span class="req ' + reqClass(point.req) + '">' + esc(point.req) + '</span>' +
            statusDot(status) +
            '<span class="point-row__arrow" aria-hidden="true">→</span>' +
          '</button>';
        }).join('') + '</div>' +
      '</div>';
    }).join('');
    return '<section class="module-panel card">' +
      '<div class="module-panel__head">' +
        '<div><p class="kicker">MODULE ' + pad(module._index + 1) + ' / ' + pad(subject.modules.length) + '</p><h2>' + esc(module.name) + '</h2><p class="module-intent">' + esc(module.intent || '') + '</p>' + moduleGuideLinkHtml(module) + '</div>' +
        '<div class="module-weight"><span>' + esc(subject.weightLabel || '大纲权重') + '</span><strong>' + esc(module.weight || '—') + '</strong></div>' +
      '</div>' +
      '<div class="chapter-list">' + chapters + '</div>' +
    '</section>';
  }

  function knowledgeContentHtml() {
    const subject = getSubject(ui.knowledge.subjectId);
    if (!subject) return '';
    const query = ui.knowledge.search.trim();
    if (query) {
      const matches = searchKnowledgeMetas(subject);
      if (!matches.length) {
        return emptyState('搜', '没有找到匹配的考点', '试试更短的关键词，或换一个科目。搜索会匹配考点名称、模块、章节、核心要点和命题提示。', '<button class="btn btn--ghost btn--sm" type="button" data-action="clear-search">清空搜索</button>');
      }
      return '<div class="search-results">' + matches.map(function (meta) {
        const point = meta.point;
        return '<button class="search-result" type="button" data-action="select-search-result" data-point="' + esc(meta.pointId) + '">' +
          '<span class="search-result__crumb">' + esc(subject.code + ' · ' + meta.module.name + ' / ' + meta.chapter.name) + ' · ' + point.req + ' · ' + statusLabel(pointStatus(meta.pointId)) + '</span>' +
          '<span class="search-result__title">' + esc(point.name) + '</span>' +
          '<span class="search-result__text">' + esc(searchSnippet(meta)) + '</span>' +
        '</button>';
      }).join('') + '</div>';
    }
    const module = subject.modules.find(function (item) { return item.id === ui.knowledge.moduleId; }) || subject.modules[0] || null;
    const selectedMeta = ui.knowledge.pointId ? POINT_META[ui.knowledge.pointId] : null;
    if (!module) {
      return emptyState('空', '暂无模块', '这门科目的知识树正在整理。', '');
    }
    if (ui.knowledge.status !== 'all' && !visiblePointMetas(subject.id, ui.knowledge.status).length) {
      return '<div class="knowledge-layout">' + moduleNavHtml(subject) + '<section class="module-panel card">' +
        emptyState('筛', '当前筛选下没有考点', '试试切换状态筛选，或查看全部考点。', '<button class="btn btn--ghost btn--sm" type="button" data-action="reset-knowledge-filters">重置筛选</button>') +
        '</section>' + detailPanelHtml(null) + '</div>';
    }
    return '<div class="knowledge-layout">' + moduleNavHtml(subject) + modulePanelHtml(subject, module) + detailPanelHtml(selectedMeta) + '</div>';
  }

  function updateKnowledgeCount() {
    const count = document.getElementById('knowledge-count');
    if (count) count.textContent = knowledgeCountText();
  }
  function renderKnowledgeContent() {
    const content = document.getElementById('knowledge-content');
    if (content) content.innerHTML = knowledgeContentHtml();
    updateKnowledgeCount();
  }
  function viewKnowledge() {
    const subject = getSubject(ui.knowledge.subjectId);
    const statuses = [['all', '全部'], ['new', '未学'], ['learning', '待巩固'], ['mastered', '已掌握']];
    return pageHead('KNOWLEDGE MAP', '把三门科目，长成一棵可检索的知识树。', '左边选模块，中间看所选模块的全部考点，右边看考点的核心要点与命题提示。点击考点切换详情，点击“练这个考点”直接进入对应练习；也可以切到精讲模式或模块导读，先把概念读透。') +
      knowledgeModeSwitch('quick') +
      subjectTabs(subject.id, 'knowledge') +
      '<div class="knowledge-toolbar">' +
        '<label class="search-box" for="knowledge-search"><svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="m20 20-3.6-3.6"></path></svg><input id="knowledge-search" type="search" placeholder="搜索 ' + esc(subject.code) + ' 考点、关键词" value="' + esc(ui.knowledge.search) + '" autocomplete="off"></label>' +
        '<div class="segmented" role="group" aria-label="考点状态筛选">' + statuses.map(function (pair) {
          const active = ui.knowledge.status === pair[0];
          return '<button type="button" class="' + (active ? 'is-active' : '') + '" data-action="status-filter" data-status="' + pair[0] + '" aria-pressed="' + active + '">' + pair[1] + '</button>';
        }).join('') + '</div>' +
        '<div class="result-count" id="knowledge-count">' + esc(knowledgeCountText()) + '</div>' +
      '</div>' +
      '<div class="knowledge-legend"><span class="legend-item">' + statusDot('new') + ' 未学</span><span class="legend-item">' + statusDot('learning') + ' 待巩固</span><span class="legend-item">' + statusDot('mastered') + ' 已掌握（对应单选答对）</span><span class="legend-item">· 点击考点查看详情</span></div>' +
      '<div id="knowledge-content">' + knowledgeContentHtml() + '</div>';
  }
  function renderKnowledgePage() {
    const subject = getSubject(ui.knowledge.subjectId);
    if (subject) ui.knowledge.subjectId = subject.id;
    app.innerHTML = viewKnowledge();
    updateNav('knowledge');
  }

  // ---------------------------------------------------------------------------
  // 精讲模式：一考点一篇
  // ---------------------------------------------------------------------------
  function lectureIdFromHash() {
    const hash = location.hash || '';
    const queryIndex = hash.indexOf('?');
    if (queryIndex === -1) return '';
    return new URLSearchParams(hash.slice(queryIndex + 1)).get('lesson') || '';
  }

  function lectureSubject(lecture) {
    const meta = lecture.pointId ? POINT_META[lecture.pointId] : null;
    return SUBJECT_BY_CODE[lecture.subject] || (meta && meta.subject) || null;
  }

  function lectureCrumb(lecture) {
    const meta = lecture.pointId ? POINT_META[lecture.pointId] : null;
    const subject = lectureSubject(lecture);
    const prefix = subject ? subject.short + ' · ' : '';
    return meta ? prefix + meta.module.name + ' / ' + meta.chapter.name : prefix.replace(/ · $/, '');
  }

  function knowledgeModeSwitch(active) {
    const items = [
      { id: 'quick', href: '#/knowledge', kicker: 'QUICK VIEW', title: '速览模式', hint: '按考点速查结论与命题提示，适合快速回顾。', badge: '' },
      { id: 'lecture', href: '#/lectures', kicker: 'LECTURE MODE', title: '精讲模式', hint: '一考点一篇，把概念讲透，再回到考点和题目。', badge: LECTURES.length ? LECTURES.length + ' 篇' : '' },
      { id: 'guides', href: '#/guides', kicker: 'MODULE GUIDES', title: '模块导读', hint: '先看清一个模块怎么学，再进入逐点精讲。', badge: MODULE_GUIDES.length ? MODULE_GUIDES.length + ' 篇' : '' }
    ];
    return '<nav class="mode-switch" aria-label="知识学习模式">' + items.map(function (item) {
      const isActive = item.id === active;
      return '<a class="mode-switch__item' + (isActive ? ' is-active' : '') + '" href="' + item.href + '"' + (isActive ? ' aria-current="page"' : '') + '>' +
        '<span class="mode-switch__kicker">' + item.kicker + '</span>' +
        '<span class="mode-switch__title">' + item.title + (item.badge ? '<span class="mode-switch__badge">' + item.badge + '</span>' : '') + '</span>' +
        '<span class="mode-switch__hint">' + item.hint + '</span>' +
      '</a>';
    }).join('') + '</nav>';
  }

  function lectureProse(paragraphs) {
    return '<div class="lecture-prose">' + (paragraphs || []).map(function (line) {
      return '<p>' + esc(line) + '</p>';
    }).join('') + '</div>';
  }

  function lectureTocHtml(lecture) {
    const steps = [{ id: 'lecture-lead', num: '00', label: '先记一句话' }].concat((lecture.sections || []).map(function (section, index) {
      return { id: 'lecture-' + section.kind, num: pad(index + 1), label: LECTURE_STEP_LABELS[section.kind] || '讲解' };
    }));
    return '<nav class="lecture-toc card" aria-label="精讲目录">' +
      '<div class="panel-head"><strong>这篇怎么读</strong><span class="panel-head__meta">8 步</span></div>' +
      '<div class="lecture-toc__list">' + steps.map(function (step) {
        return '<button class="lecture-toc__item" type="button" data-action="lecture-scroll" data-target="' + esc(step.id) + '">' +
          '<span class="lecture-toc__num">' + step.num + '</span><span>' + esc(step.label) + '</span>' +
        '</button>';
      }).join('') + '</div>' +
    '</nav>';
  }

  function lectureCheckHtml(section) {
    const question = QUESTION_BY_ID[section.questionId];
    if (!question) {
      return '<div class="lecture-check"><p class="lecture-check__stem">这道检测题暂时不可用。</p></div>';
    }
    const selected = ui.lectures.selected;
    const submitted = ui.lectures.submitted;
    const correct = submitted && selected === question.answer;
    const options = (question.options || []).map(function (option, index) {
      let classes = 'lecture-check__option';
      if (selected === index) classes += ' is-selected';
      if (submitted) {
        if (index === question.answer) classes += ' is-correct';
        else if (selected === index) classes += ' is-wrong';
      }
      return '<button class="' + classes + '" type="button" data-action="lecture-check-option" data-index="' + index + '"' + (submitted ? ' disabled' : '') + '>' +
        '<span class="lecture-check__letter">' + 'ABCD'[index] + '</span>' +
        '<span class="lecture-check__text">' + esc(option) + '</span>' +
      '</button>';
    }).join('');
    const feedback = submitted ? '<div class="lecture-check__feedback ' + (correct ? 'is-correct' : 'is-wrong') + '">' +
      (correct ? '回答正确' : '再看一眼') + '<span>' + (correct ? '概念接住了。试着自己复述一遍，再去做正式练习。' : '正确选项已标出，读完解析再试一次。') + '</span>' +
    '</div>' : '';
    const explanation = submitted ? '<p class="lecture-check__explanation"><strong>解析：</strong>' + esc(question.explanation || '') + '</p>' : '';
    const actions = '<div class="lecture-check__actions">' +
      (submitted
        ? '<button class="btn btn--ghost btn--sm" type="button" data-action="lecture-check-reset">再做一次</button>'
        : '<button class="btn btn--primary btn--sm" type="button" data-action="lecture-check-submit"' + (selected == null ? ' disabled' : '') + '>提交答案</button>') +
      '<span class="lecture-check__note">' + esc(section.note || '') + '</span>' +
    '</div>';
    return '<div class="lecture-check" data-check="' + esc(question.id) + '">' +
      '<p class="lecture-check__stem">' + esc(question.stem) + '</p>' +
      '<div class="lecture-check__options">' + options + '</div>' +
      feedback + explanation + actions +
    '</div>';
  }

  function lectureSectionHtml(section, index) {
    const label = LECTURE_STEP_LABELS[section.kind] || '讲解';
    let body = '';
    if (section.kind === 'scene' || section.kind === 'exam') {
      body = lectureProse(section.paragraphs);
    } else if (section.kind === 'definition') {
      body = (section.intro ? '<p class="lecture-intro">' + esc(section.intro) + '</p>' : '') +
        '<dl class="definition-list">' + (section.items || []).map(function (item) {
          return '<div class="definition-item"><dt>' + esc(item.term) + '</dt><dd>' + esc(item.text) + '</dd></div>';
        }).join('') + '</dl>';
    } else if (section.kind === 'examples') {
      body = (section.intro ? '<p class="lecture-intro">' + esc(section.intro) + '</p>' : '') +
        '<div class="example-grid">' + (section.items || []).map(function (item) {
          const isBad = item.tone === 'bad';
          return '<div class="example-card ' + (isBad ? 'example-card--bad' : 'example-card--good') + '">' +
            '<span class="example-label">' + esc(item.label || (isBad ? '反例' : '正例')) + '</span>' +
            '<p>' + esc(item.text) + '</p>' +
          '</div>';
        }).join('') + '</div>';
    } else if (section.kind === 'contrast') {
      body = (section.intro ? '<p class="lecture-intro">' + esc(section.intro) + '</p>' : '') +
        '<div class="contrast-list">' + (section.items || []).map(function (item) {
          return '<div class="contrast-item">' +
            '<div class="contrast-pair"><span class="contrast-side">' + esc(item.left) + '</span><span class="contrast-vs">VS</span><span class="contrast-side contrast-side--right">' + esc(item.right) + '</span></div>' +
            '<p>' + esc(item.text) + '</p>' +
          '</div>';
        }).join('') + '</div>';
    } else if (section.kind === 'memory') {
      body = '<ul class="memory-list">' + (section.items || []).map(function (line) {
        return '<li>' + esc(line) + '</li>';
      }).join('') + '</ul>';
    } else if (section.kind === 'check') {
      body = lectureCheckHtml(section);
    }
    return '<section class="lecture-section" id="lecture-' + esc(section.kind) + '">' +
      '<div class="lecture-step"><span class="lecture-step__num">' + pad(index + 1) + '</span><span class="lecture-step__label">' + esc(label) + '</span></div>' +
      '<h2>' + esc(section.title || label) + '</h2>' +
      body +
    '</section>';
  }

  function catalogSubjectChips(activeId, context, counts) {
    const items = [{ id: 'all', label: '全部', count: counts.all || 0 }].concat(SUBJECTS.map(function (subject) {
      return { id: subject.id, label: subject.code + ' · ' + subject.short, count: counts[subject.id] || 0 };
    }));
    return '<div class="chip-row catalog-subjects" role="group" aria-label="按科目筛选">' + items.map(function (item) {
      const active = activeId === item.id;
      return '<button class="chip' + (active ? ' is-active' : '') + '" type="button" data-action="select-catalog-subject" data-context="' + esc(context) + '" data-subject="' + esc(item.id) + '" aria-pressed="' + active + '">' +
        esc(item.label) + '<span class="chip__count">' + item.count + '</span></button>';
    }).join('') + '</div>';
  }

  function lectureSubjectCounts() {
    const counts = { all: LECTURES.length };
    LECTURES.forEach(function (lecture) {
      const meta = lecture.pointId ? POINT_META[lecture.pointId] : null;
      if (meta) counts[meta.subjectId] = (counts[meta.subjectId] || 0) + 1;
    });
    return counts;
  }

  function ensureLectureFilters() {
    if (ui.lectures.subjectId !== 'all' && !SUBJECT_BY_ID[ui.lectures.subjectId]) ui.lectures.subjectId = 'all';
    if (ui.lectures.moduleId !== 'all' && !POINTS_BY_MODULE[ui.lectures.moduleId]) ui.lectures.moduleId = 'all';
    if (ui.lectures.subjectId !== 'all' && ui.lectures.moduleId !== 'all') {
      const meta = (POINTS_BY_MODULE[ui.lectures.moduleId] || [])[0];
      if (meta && meta.subjectId !== ui.lectures.subjectId) ui.lectures.moduleId = 'all';
    }
  }

  function filteredLectures() {
    ensureLectureFilters();
    return LECTURES.filter(function (lecture) {
      const meta = lecture.pointId ? POINT_META[lecture.pointId] : null;
      if (ui.lectures.subjectId !== 'all' && (!meta || meta.subjectId !== ui.lectures.subjectId)) return false;
      if (ui.lectures.moduleId !== 'all' && (!meta || meta.moduleId !== ui.lectures.moduleId)) return false;
      return true;
    });
  }

  function lectureModuleOptions() {
    const subjects = ui.lectures.subjectId === 'all' ? SUBJECTS : [SUBJECT_BY_ID[ui.lectures.subjectId]].filter(Boolean);
    let html = '<option value="all">全部模块</option>';
    subjects.forEach(function (subject) {
      html += '<optgroup label="' + esc(subject.code + ' · ' + subject.name) + '">';
      subject.modules.forEach(function (module) {
        const count = (POINTS_BY_MODULE[module.id] || []).length;
        html += '<option value="' + esc(module.id) + '"' + (ui.lectures.moduleId === module.id ? ' selected' : '') + '>' +
          esc(pad(module._index + 1) + ' · ' + module.name + '（' + count + ' 点）') +
        '</option>';
      });
      html += '</optgroup>';
    });
    return html;
  }

  function viewLectureIndex() {
    const list = filteredLectures();
    const counts = lectureSubjectCounts();
    const hasFilter = ui.lectures.subjectId !== 'all' || ui.lectures.moduleId !== 'all';
    const cards = list.map(function (lecture) {
      const meta = lecture.pointId ? POINT_META[lecture.pointId] : null;
      const subject = lectureSubject(lecture);
      return '<a class="lecture-card card" href="#/lectures?lesson=' + encodeURIComponent(lecture.id) + '">' +
        '<div class="lecture-card__top">' +
          '<span class="lecture-card__code">' + esc(subject ? subject.code : lecture.subject) + '</span>' +
          '<span class="lecture-card__subject">' + esc(subject ? subject.name : '') + '</span>' +
          '<span class="lecture-card__kind">精讲</span>' +
        '</div>' +
        '<h2 class="lecture-card__title">' + esc(lecture.title) + '</h2>' +
        '<p class="lecture-card__subtitle">' + esc(lecture.subtitle || (meta ? meta.point.tip : '')) + '</p>' +
        '<p class="lecture-card__crumb">' + esc(lectureCrumb(lecture)) + '</p>' +
        '<div class="lecture-card__foot"><span>约 ' + esc(lecture.readMinutes || 4) + ' 分钟</span><span>读一篇精讲 →</span></div>' +
      '</a>';
    }).join('');

    return pageHead('LECTURE MODE', '把每个考点，<em>讲成能听懂的一篇。</em>', '一考点一篇：不只给结论，而是把概念拆开讲清楚。按科目、模块筛选，读完直接回到考点和题目里验证。') +
      knowledgeModeSwitch('lecture') +
      '<div class="catalog-toolbar card">' +
        '<div class="catalog-toolbar__group">' +
          '<span class="catalog-toolbar__label">科目</span>' +
          catalogSubjectChips(ui.lectures.subjectId, 'lectures', counts) +
        '</div>' +
        '<div class="catalog-toolbar__group">' +
          '<label class="catalog-toolbar__label" for="lecture-module">模块</label>' +
          '<select class="select catalog-toolbar__select" id="lecture-module">' + lectureModuleOptions() + '</select>' +
        '</div>' +
        '<span class="catalog-toolbar__count">' + (hasFilter ? '筛选到 ' + list.length + ' 篇' : '全部 ' + list.length + ' 篇') + '</span>' +
      '</div>' +
      '<div class="lecture-index__head"><div><p class="kicker">LECTURE LIBRARY</p><h2>' + (hasFilter ? '筛选结果' : '全部考点精讲') + '</h2></div><span>每篇约 4 分钟</span></div>' +
      (cards ? '<div class="lecture-grid">' + cards + '</div>' :
        emptyState('空', '当前筛选下没有精讲', '换一个科目或模块，或者查看全部精讲。', '<button class="btn btn--ghost btn--sm" type="button" data-action="reset-lecture-filters">查看全部精讲</button>'));
  }

  function viewLecture(lecture) {
    const meta = lecture.pointId ? POINT_META[lecture.pointId] : null;
    const subject = lectureSubject(lecture);
    const point = meta ? meta.point : null;
    const questions = lecture.pointId ? (QUESTIONS_BY_POINT[lecture.pointId] || []) : [];
    const index = LECTURES.findIndex(function (item) { return item.id === lecture.id; });
    const toc = lectureTocHtml(lecture);
    const sections = (lecture.sections || []).map(function (section, sectionIndex) {
      return lectureSectionHtml(section, sectionIndex);
    }).join('');

    const asidePoint = meta && point ? '<div class="lecture-aside-card card">' +
      '<p class="kicker">关联考点</p>' +
      '<strong>' + esc(point.name) + '</strong>' +
      '<p>' + esc(point.tip || '') + '</p>' +
      '<button class="btn btn--coral btn--sm btn--block" type="button" data-action="start-point-practice" data-point="' + esc(lecture.pointId) + '"' + (questions.length ? '' : ' disabled') + '>练这个考点（' + questions.length + ' 题）</button>' +
      '<button class="btn btn--ghost btn--sm btn--block" type="button" data-action="open-lecture-point" data-point="' + esc(lecture.pointId) + '">看速览考点</button>' +
    '</div>' : '';

    return '<div class="lecture-page">' +
      '<div class="lecture-topline"><a class="lecture-back" href="#/lectures">← 全部精讲</a><span class="lecture-topline__meta">LECTURE MODE · ' + (index + 1) + ' / ' + LECTURES.length + '</span></div>' +
      '<header class="lecture-hero">' +
        '<div>' +
          '<p class="kicker">' + esc(lecture.subject + (subject ? ' · ' + subject.name : '')) + '</p>' +
          '<h1 class="lecture-title">' + esc(lecture.title) + '</h1>' +
          '<p class="lecture-subtitle">' + esc(lecture.subtitle || '') + '</p>' +
          '<p class="lecture-crumb">' + esc(lectureCrumb(lecture)) + '</p>' +
        '</div>' +
        '<div class="lecture-hero__side">' +
          '<strong>' + esc(lecture.readMinutes || 4) + '<small>分钟</small></strong>' +
          '<span>先读懂 · 再做题</span>' +
        '</div>' +
      '</header>' +
      '<div class="lecture-layout">' +
        '<aside class="lecture-aside">' + toc + asidePoint + '</aside>' +
        '<article class="lecture-body">' +
          '<section class="lecture-lead" id="lecture-lead">' +
            '<div class="lecture-step"><span class="lecture-step__num">00</span><span class="lecture-step__label">先记一句话</span></div>' +
            '<p>' + esc(lecture.lead || '') + '</p>' +
          '</section>' +
          sections +
          '<div class="lecture-foot"><a class="lecture-back" href="#/lectures">← 全部精讲</a><span>读完记得回到考点，做一道题验证</span></div>' +
        '</article>' +
      '</div>' +
    '</div>';
  }

  function viewLectures() {
    const lessonId = lectureIdFromHash();
    if (!lessonId) {
      ui.lectures.lessonId = null;
      ui.lectures.selected = null;
      ui.lectures.submitted = false;
      return viewLectureIndex();
    }
    const lecture = LECTURE_BY_ID[lessonId];
    if (!lecture) {
      return pageHead('LECTURE MODE', '这份精讲还在路上。', '链接可能已经失效，回到全部精讲重新选择即可。') +
        knowledgeModeSwitch('lecture') +
        emptyState('寻', '没有找到这份精讲', '返回全部精讲重新选择。', '<a class="btn btn--primary btn--sm" href="#/lectures">返回全部精讲</a>');
    }
    if (ui.lectures.lessonId !== lecture.id) {
      ui.lectures.lessonId = lecture.id;
      ui.lectures.selected = null;
      ui.lectures.submitted = false;
    }
    return viewLecture(lecture);
  }

  function renderLecturePage() {
    app.innerHTML = viewLectures();
    updateNav('lectures');
  }

  // ---------------------------------------------------------------------------
  // 模块导读
  // ---------------------------------------------------------------------------
  function guideIdFromHash() {
    const hash = location.hash || '';
    const queryIndex = hash.indexOf('?');
    if (queryIndex === -1) return '';
    return new URLSearchParams(hash.slice(queryIndex + 1)).get('module') || '';
  }

  function guideSubject(guide) {
    return guide ? SUBJECT_BY_CODE[guide.subject] || null : null;
  }

  function guideModule(guide) {
    const subject = guideSubject(guide);
    if (!subject || !guide) return null;
    return subject.modules.find(function (module) { return module.id === guide.moduleId; }) || null;
  }

  function guideStats(guide) {
    const module = guideModule(guide);
    return {
      chapters: module ? module.chapters.length : 0,
      points: module ? (POINTS_BY_MODULE[module.id] || []).length : 0,
      questions: module ? (QUESTIONS_BY_MODULE[module.id] || []).length : 0
    };
  }

  function guideSubjectCounts() {
    const counts = { all: MODULE_GUIDES.length };
    MODULE_GUIDES.forEach(function (guide) {
      const subject = guideSubject(guide);
      if (subject) counts[subject.id] = (counts[subject.id] || 0) + 1;
    });
    return counts;
  }

  function ensureGuideFilters() {
    if (ui.guides.subjectId !== 'all' && !SUBJECT_BY_ID[ui.guides.subjectId]) ui.guides.subjectId = 'all';
  }

  function guideTocHtml() {
    const steps = [
      { id: 'guide-lead', num: '00', label: '导读主线' },
      { id: 'guide-overview', num: '01', label: '模块全景' },
      { id: 'guide-questions', num: '02', label: '核心问题' },
      { id: 'guide-sequence', num: '03', label: '学习顺序' },
      { id: 'guide-exam', num: '04', label: '考场用法' },
      { id: 'guide-memory', num: '05', label: '记忆锚点' }
    ];
    return '<nav class="lecture-toc card" aria-label="模块导读目录">' +
      '<div class="panel-head"><strong>怎么读这篇导读</strong><span class="panel-head__meta">6 步</span></div>' +
      '<div class="lecture-toc__list">' + steps.map(function (step) {
        return '<button class="lecture-toc__item" type="button" data-action="guide-scroll" data-target="' + esc(step.id) + '">' +
          '<span class="lecture-toc__num">' + step.num + '</span><span>' + esc(step.label) + '</span>' +
        '</button>';
      }).join('') + '</div>' +
    '</nav>';
  }

  function guideQuestionsHtml(guide) {
    return '<div class="guide-questions">' + (guide.questions || []).map(function (item, index) {
      return '<div class="guide-question">' +
        '<p class="guide-question__q"><span class="guide-question__num">Q' + (index + 1) + '</span>' + esc(item.q) + '</p>' +
        '<p class="guide-question__a">' + esc(item.a) + '</p>' +
      '</div>';
    }).join('') + '</div>';
  }

  function guideSequenceHtml(guide) {
    return '<ol class="guide-sequence">' + (guide.sequence || []).map(function (step, index) {
      return '<li>' +
        '<span class="guide-sequence__num">' + pad(index + 1) + '</span>' +
        '<div><strong>' + esc(step.title) + '</strong><p>' + esc(step.text) + '</p></div>' +
      '</li>';
    }).join('') + '</ol>';
  }

  function guideAsideHtml(guide) {
    const stats = guideStats(guide);
    const moduleId = guide.moduleId;
    return guideTocHtml() +
      '<div class="lecture-aside-card card">' +
        '<p class="kicker">关联模块</p>' +
        '<strong>' + esc(guide.title) + '</strong>' +
        '<p>' + esc(stats.chapters + ' 章 · ' + stats.points + ' 个考点 · ' + stats.questions + ' 道题') + '</p>' +
        '<button class="btn btn--coral btn--sm btn--block" type="button" data-action="practice-module" data-module="' + esc(moduleId) + '"' + (stats.questions ? '' : ' disabled') + '>练这个模块（' + stats.questions + ' 题）</button>' +
        '<button class="btn btn--ghost btn--sm btn--block" type="button" data-action="open-guide-module" data-module="' + esc(moduleId) + '">看速览考点</button>' +
      '</div>';
  }

  function viewGuideIndex() {
    ensureGuideFilters();
    const subject = ui.guides.subjectId === 'all' ? null : SUBJECT_BY_ID[ui.guides.subjectId];
    const list = MODULE_GUIDES.filter(function (guide) {
      return !subject || guide.subject === subject.code;
    });
    const cards = list.map(function (guide) {
      const guideSubjectInfo = guideSubject(guide);
      const module = guideModule(guide);
      const stats = guideStats(guide);
      return '<a class="lecture-card guide-card card" href="#/guides?module=' + encodeURIComponent(guide.id) + '">' +
        '<div class="lecture-card__top">' +
          '<span class="lecture-card__code">' + esc(guideSubjectInfo ? guideSubjectInfo.code : guide.subject) + '</span>' +
          '<span class="lecture-card__subject">' + esc(guideSubjectInfo ? guideSubjectInfo.name : '') + '</span>' +
          '<span class="lecture-card__kind">模块导读</span>' +
        '</div>' +
        '<p class="guide-card__module">MODULE ' + pad(module ? module._index + 1 : 0) + '</p>' +
        '<h2 class="lecture-card__title">' + esc(guide.title) + '</h2>' +
        '<p class="lecture-card__subtitle">' + esc(guide.subtitle || '') + '</p>' +
        '<p class="lecture-card__crumb">' + stats.chapters + ' 章 · ' + stats.points + ' 个考点 · ' + stats.questions + ' 道题</p>' +
        '<div class="lecture-card__foot"><span>约 ' + esc(guide.readMinutes || 5) + ' 分钟</span><span>读模块导读 →</span></div>' +
      '</a>';
    }).join('');
    const hasFilter = ui.guides.subjectId !== 'all';

    return pageHead('MODULE GUIDES', '先看清一个模块，<em>再开始逐点学。</em>', '每个模块在讲什么、几个核心问题、学习顺序、考场用法。先建立模块全景，再进入同一模块的考点精讲，不容易学到后面忘了前面。') +
      knowledgeModeSwitch('guides') +
      '<div class="catalog-toolbar card">' +
        '<div class="catalog-toolbar__group">' +
          '<span class="catalog-toolbar__label">科目</span>' +
          catalogSubjectChips(ui.guides.subjectId, 'guides', guideSubjectCounts()) +
        '</div>' +
        '<span class="catalog-toolbar__count">' + (hasFilter ? '筛选到 ' + list.length + ' 篇' : '全部 ' + list.length + ' 篇') + '</span>' +
      '</div>' +
      '<div class="lecture-index__head"><div><p class="kicker">MODULE NOTES</p><h2>' + (hasFilter ? '筛选结果' : MODULE_GUIDES.length + ' 个模块导读') + '</h2></div><span>每个模块约 5 分钟</span></div>' +
      (cards ? '<div class="lecture-grid">' + cards + '</div>' :
        emptyState('空', '当前筛选下没有模块导读', '换一个科目，或者查看全部模块导读。', '<button class="btn btn--ghost btn--sm" type="button" data-action="select-catalog-subject" data-context="guides" data-subject="all">查看全部模块导读</button>'));
  }

  function viewGuide(guide) {
    const subject = guideSubject(guide);
    const module = guideModule(guide);
    const index = MODULE_GUIDES.findIndex(function (item) { return item.id === guide.id; });
    const stats = guideStats(guide);
    return '<div class="lecture-page guide-page">' +
      '<div class="lecture-topline"><a class="lecture-back" href="#/guides">← 全部模块导读</a><span class="lecture-topline__meta">MODULE GUIDES · ' + (index + 1) + ' / ' + MODULE_GUIDES.length + '</span></div>' +
      '<header class="lecture-hero">' +
        '<div>' +
          '<p class="kicker">' + esc(subject ? subject.code + ' · ' + subject.name : guide.subject) + '</p>' +
          '<h1 class="lecture-title">' + esc(guide.title) + '</h1>' +
          '<p class="lecture-subtitle">' + esc(guide.subtitle || '') + '</p>' +
          '<p class="lecture-crumb">' + esc((subject ? subject.code + ' · ' + subject.name : '') + ' / 模块导读') + '</p>' +
        '</div>' +
        '<div class="lecture-hero__side">' +
          '<strong>' + esc(guide.readMinutes || 5) + '<small>分钟</small></strong>' +
          '<span>先看全貌 · 再抓重点</span>' +
        '</div>' +
      '</header>' +
      '<div class="lecture-layout">' +
        '<aside class="lecture-aside">' + guideAsideHtml(guide) + '</aside>' +
        '<article class="lecture-body">' +
          '<section class="lecture-lead" id="guide-lead">' +
            '<div class="lecture-step"><span class="lecture-step__num">00</span><span class="lecture-step__label">导读主线</span></div>' +
            '<p>' + esc(guide.lead || '') + '</p>' +
          '</section>' +
          '<section class="lecture-section" id="guide-overview">' +
            '<div class="lecture-step"><span class="lecture-step__num">01</span><span class="lecture-step__label">模块全景</span></div>' +
            '<h2>这个模块在讲什么</h2>' + lectureProse(guide.overview) +
          '</section>' +
          '<section class="lecture-section" id="guide-questions">' +
            '<div class="lecture-step"><span class="lecture-step__num">02</span><span class="lecture-step__label">核心问题</span></div>' +
            '<h2>几个核心问题</h2>' + guideQuestionsHtml(guide) +
          '</section>' +
          '<section class="lecture-section" id="guide-sequence">' +
            '<div class="lecture-step"><span class="lecture-step__num">03</span><span class="lecture-step__label">学习顺序</span></div>' +
            '<h2>先学什么，后学什么</h2>' + guideSequenceHtml(guide) +
          '</section>' +
          '<section class="lecture-section" id="guide-exam">' +
            '<div class="lecture-step"><span class="lecture-step__num">04</span><span class="lecture-step__label">考场用法</span></div>' +
            '<h2>考试怎么用</h2>' + lectureProse(guide.exam) +
          '</section>' +
          '<section class="lecture-section" id="guide-memory">' +
            '<div class="lecture-step"><span class="lecture-step__num">05</span><span class="lecture-step__label">记忆锚点</span></div>' +
            '<h2>带走几条锚点</h2>' +
            '<ul class="memory-list">' + (guide.memory || []).map(function (line) { return '<li>' + esc(line) + '</li>'; }).join('') + '</ul>' +
          '</section>' +
          '<div class="lecture-foot"><a class="lecture-back" href="#/guides">← 全部模块导读</a><span>' + esc((module ? stats.chapters + ' 章' : '') + ' · 读完导读，回到考点逐点精讲') + '</span></div>' +
        '</article>' +
      '</div>' +
    '</div>';
  }

  function viewGuides() {
    const guideId = guideIdFromHash();
    if (!guideId) return viewGuideIndex();
    const guide = GUIDE_BY_MODULE[guideId];
    if (!guide) {
      return pageHead('MODULE GUIDES', '这份模块导读还在路上。', '链接可能已经失效，回到全部模块导读重新选择即可。') +
        knowledgeModeSwitch('guides') +
        emptyState('寻', '没有找到这份模块导读', '返回全部模块导读重新选择。', '<a class="btn btn--primary btn--sm" href="#/guides">返回模块导读</a>');
    }
    return viewGuide(guide);
  }

  function renderGuidesPage() {
    app.innerHTML = viewGuides();
    updateNav('guides');
  }

  // ---------------------------------------------------------------------------
  // Practice hub
  // ---------------------------------------------------------------------------
  function practiceQuestionList() {
    const subject = getSubject(ui.practice.subjectId);
    if (!subject) return [];
    let list = ui.practice.moduleId === 'all'
      ? (QUESTIONS_BY_SUBJECT[subject.code] || [])
      : (QUESTIONS_BY_MODULE[ui.practice.moduleId] || []);
    if (ui.practice.type !== '全部') list = list.filter(function (q) { return q.type === ui.practice.type; });
    return list;
  }
  function practiceModuleLabel(subject) {
    if (ui.practice.moduleId === 'all') return '全部模块';
    const module = subject.modules.find(function (item) { return item.id === ui.practice.moduleId; });
    return module ? module.name : '全部模块';
  }
  function typeCountsForCurrentScope(subject) {
    const list = ui.practice.moduleId === 'all'
      ? (QUESTIONS_BY_SUBJECT[subject.code] || [])
      : (QUESTIONS_BY_MODULE[ui.practice.moduleId] || []);
    const counts = {};
    list.forEach(function (q) { counts[q.type] = (counts[q.type] || 0) + 1; });
    return { list: list, counts: counts };
  }
  function viewPractice() {
    ensurePracticeSelection();
    const subject = getSubject(ui.practice.subjectId);
    const list = practiceQuestionList();
    const unseen = list.filter(function (q) { return !state.lastResults[q.id]; });
    const scope = typeCountsForCurrentScope(subject);
    const allowed = TYPE_ORDER[subject.code] || [];
    const maxTypeCount = Math.max.apply(null, allowed.map(function (type) { return scope.counts[type] || 0; }).concat([1]));
    return pageHead('PRACTICE', '刷题不是越多越好，<em>先把薄弱点练透。</em>', '按科目、模块和题型自由组合。单选提交即判分，主观题对照参考答案自评；答错自动进入错题本，答对后自动移出。') +
      subjectTabs(subject.id, 'practice') +
      '<div class="practice-hub">' +
        '<section class="practice-builder card">' +
          '<h2 class="builder-title">选择题型与范围</h2>' +
          '<p class="builder-desc">当前科目：' + esc(subject.code + ' · ' + subject.name) + '。建议先按模块练基础单选，再用主观题检查答题框架。</p>' +
          '<div class="field">' +
            '<label class="field__label" for="practice-module">范围 <span class="field__value">' + esc(practiceModuleLabel(subject)) + '</span></label>' +
            '<select class="select practice-module-select" id="practice-module">' +
              '<option value="all"' + (ui.practice.moduleId === 'all' ? ' selected' : '') + '>全部模块</option>' +
              subject.modules.map(function (module) {
                return '<option value="' + esc(module.id) + '"' + (ui.practice.moduleId === module.id ? ' selected' : '') + '>' + esc(pad(module._index + 1) + ' · ' + module.name) + '</option>';
              }).join('') +
            '</select>' +
          '</div>' +
          '<div class="field">' +
            '<div class="field__label">题型 <span class="field__value">' + esc(ui.practice.type) + '</span></div>' +
            '<div class="chip-row">' +
              '<button class="chip' + (ui.practice.type === '全部' ? ' is-active' : '') + '" type="button" data-action="select-type" data-type="全部">全部题型 <span class="chip__count">' + scope.list.length + '</span></button>' +
              allowed.map(function (type) {
                return '<button class="chip' + (ui.practice.type === type ? ' is-active' : '') + '" type="button" data-action="select-type" data-type="' + esc(type) + '">' + esc(type) + ' <span class="chip__count">' + (scope.counts[type] || 0) + '</span></button>';
              }).join('') +
            '</div>' +
          '</div>' +
          '<div class="builder-meta">当前范围 <strong>' + list.length + '</strong> 道题 · 未做 <strong>' + unseen.length + '</strong> 题</div>' +
          '<div class="builder-actions">' +
            '<button class="btn btn--primary" type="button" data-action="start-practice" data-mode="order"' + (list.length ? '' : ' disabled') + '>顺序刷题</button>' +
            '<button class="btn btn--ghost" type="button" data-action="start-practice" data-mode="random"' + (list.length ? '' : ' disabled') + '>随机抽题</button>' +
            '<button class="btn btn--soft" type="button" data-action="start-practice" data-mode="unseen"' + (unseen.length ? '' : ' disabled') + '>只练未做</button>' +
          '</div>' +
        '</section>' +
        '<aside class="practice-side">' +
          '<div class="side-card card"><h3>题型分布</h3><div class="type-count-list">' +
            allowed.map(function (type) {
              const count = scope.counts[type] || 0;
              return '<div class="type-count"><strong>' + esc(type) + '</strong><div class="type-count__bar"><span style="width:' + percent(count, maxTypeCount || 1) + '%"></span></div><span class="type-count__num">' + count + '</span></div>';
            }).join('') +
          '</div></div>' +
          '<div class="side-card card"><h3>刷题方法</h3>' +
            '<p class="practice-note"><strong>先学后练：</strong>先看知识树里的核心要点和命题提示，再开始做题，更容易建立稳定框架。</p>' +
            '<p class="practice-note"><strong>错题闭环：</strong>答错自动进入错题本；回到考点重学后，再重做直到答对移出。</p>' +
            '<p class="practice-note"><strong>主观题：</strong>先自己写要点，再对照参考答案自评；不要只看“会了”的感觉。</p>' +
          '</div>' +
          '<div class="side-card card"><h3>官方结构 · ' + esc(subject.code) + '</h3>' +
            '<div class="exam-mini">' + (subject.examRows || []).map(function (row) { return '<div><span>' + esc(row.name) + '</span><span>' + esc(row.detail) + '</span></div>'; }).join('') + '</div>' +
            '<p class="practice-note" style="margin-top:12px">' + esc(subject.weightNote || '') + '</p>' +
          '</div>' +
        '</aside>' +
      '</div>';
  }
  function renderPracticePage() {
    ensurePracticeSelection();
    app.innerHTML = viewPractice();
    updateNav('practice');
  }
  function buildPracticeQueue(mode) {
    let list = practiceQuestionList();
    if (mode === 'unseen') list = list.filter(function (q) { return !state.lastResults[q.id]; });
    if (mode === 'random') list = shuffle(list).slice(0, 20);
    return list.map(function (q) { return q.id; });
  }

  // ---------------------------------------------------------------------------
  // Session
  // ---------------------------------------------------------------------------
  function startSession(ids, options) {
    options = options || {};
    const queue = (ids || []).filter(function (id) { return Boolean(QUESTION_BY_ID[id]); });
    if (!queue.length) {
      toast('当前没有可练习的题目');
      return;
    }
    session = {
      queue: queue,
      idx: 0,
      answers: [],
      drafts: {},
      origin: options.origin || 'practice',
      returnTo: options.returnTo || 'practice',
      lectureId: options.lectureId || null,
      guideId: options.guideId || null,
      startedAt: Date.now(),
      done: false,
      ui: { selected: null, submitted: false, correct: null, revealed: false }
    };
    if (parseRoute() === 'session') render();
    else location.hash = '#/session';
  }
  function currentQuestion() {
    if (!session || session.done) return null;
    return QUESTION_BY_ID[session.queue[session.idx]] || null;
  }
  function recordCurrentAnswer(correct) {
    const q = currentQuestion();
    if (!q || session.ui.submitted) return;
    const now = Date.now();
    state.lastResults[q.id] = { correct: Boolean(correct), ts: now };
    if (correct) {
      delete state.wrong[q.id];
    } else {
      const previous = state.wrong[q.id];
      state.wrong[q.id] = { ts: now, count: (previous && previous.count ? previous.count : 0) + 1 };
      if (POINT_META[q.pointId]) delete state.manualMastered[q.pointId];
    }
    state.attempts.push({ id: q.id, correct: Boolean(correct), ts: now });
    if (state.attempts.length > MAX_ATTEMPTS) state.attempts = state.attempts.slice(-MAX_ATTEMPTS);
    saveState();
    session.ui.submitted = true;
    session.ui.correct = Boolean(correct);
    session.answers.push({ qid: q.id, correct: Boolean(correct), ts: now });
  }
  function renderSessionPage() {
    if (!session) {
      navigate('practice');
      return;
    }
    app.innerHTML = session.done ? sessionSummaryHtml() : viewSession();
    updateNav('session');
  }
  function viewSession() {
    const q = currentQuestion();
    if (!q) {
      session.done = true;
      return sessionSummaryHtml();
    }
    const meta = POINT_META[q.pointId] || null;
    const subject = SUBJECT_BY_CODE[q.subject] || (meta && meta.subject);
    const pointName = meta ? meta.point.name : '未关联考点';
    const total = session.queue.length;
    const answeredCurrent = session.ui.submitted;
    const progress = session.answers.length;
    let answerArea = '';
    if (q.type === '单选') {
      const options = (q.options || []).map(function (option, index) {
        let classes = 'q-option';
        if (session.ui.selected === index && !answeredCurrent) classes += ' is-selected';
        if (session.ui.selected === index) classes += ' is-selected';
        if (answeredCurrent) {
          if (index === q.answer) classes += ' is-correct';
          else if (session.ui.selected === index) classes += ' is-wrong';
        }
        return '<button class="' + classes + '" type="button" data-action="choose-option" data-index="' + index + '"' + (answeredCurrent ? ' disabled' : '') + '>' +
          '<span class="q-option__letter">' + 'ABCD'[index] + '</span><span class="q-option__text">' + esc(option) + '</span>' +
        '</button>';
      }).join('');
      const selected = session.ui.selected;
      if (!answeredCurrent) {
        answerArea = '<div class="q-options">' + options + '</div>' +
          '<div class="q-actions"><span class="q-actions__left">按 1–4 选择 · Enter 提交</span>' +
            '<button class="btn btn--primary" type="button" data-action="submit-answer"' + (selected == null ? ' disabled' : '') + '>提交答案</button>' +
          '</div>';
      } else {
        const correct = session.ui.correct;
        const correctOption = q.options && q.options[q.answer] != null ? 'ABCD'[q.answer] + '．' + q.options[q.answer] : '';
        answerArea = '<div class="feedback ' + (correct ? 'feedback--correct' : 'feedback--wrong') + '"><h3>' + (correct ? '回答正确' : '这题没答对') + '</h3>' +
          (correct ? '' : '<p><strong>正确答案：</strong>' + esc(correctOption) + '</p>') +
          '<p>' + esc(q.explanation || '') + '</p>' +
          '<p class="feedback__note">' + (correct ? '本题已从错题本移除（如果之前做错过）。' : '已加入错题本，之后可以回到这里重做。') + '</p></div>' +
          '<div class="q-actions"><span class="q-actions__left">按 Enter 继续</span>' +
            '<button class="btn btn--primary" type="button" data-action="next-question">' + (session.idx + 1 >= total ? '查看本轮结果 →' : '下一题 →') + '</button>' +
          '</div>';
      }
    } else {
      const revealed = session.ui.revealed;
      const reference = (q.referenceAnswer || []).map(function (line) { return '<li>' + esc(line) + '</li>'; }).join('');
      if (!revealed) {
        answerArea = '<p class="q-subjective-intro">这是主观题。建议先在草稿区写下自己的要点，再对照参考答案自评；这样比直接看答案记得牢。</p>' +
          '<textarea class="q-input" id="answer-draft" placeholder="先写自己的答题思路（只作为草稿，不会被提交）…">' + esc(session.drafts[q.id] || '') + '</textarea>' +
          '<div class="q-actions"><span class="q-actions__left">对照答案后自评，答错会自动进入错题本</span>' +
            '<button class="btn btn--primary" type="button" data-action="reveal-answer">查看参考答案</button>' +
          '</div>';
      } else {
        const referenceBox = '<div class="reference-box"><h4>参考答案 / 评分要点</h4><ol>' + reference + '</ol></div>';
        if (!answeredCurrent) {
          answerArea = referenceBox +
            '<div class="self-assess"><p>看完参考答案，诚实评估一下：</p><div class="self-assess__actions">' +
              '<button class="btn btn--primary btn--sm" type="button" data-action="self-assess" data-correct="true">答得不错</button>' +
              '<button class="btn btn--ghost btn--sm" type="button" data-action="self-assess" data-correct="false">还需复习</button>' +
            '</div></div>';
        } else {
          const correct = session.ui.correct;
          answerArea = referenceBox +
            '<div class="feedback ' + (correct ? 'feedback--correct' : 'feedback--wrong') + '"><h3>' + (correct ? '已记录：答得不错' : '已记录：还需复习') + '</h3>' +
            '<p>' + (correct ? '这道题会从错题本移除（如果之前做错过）。' : '已加入错题本，之后可以回到这里重做。') + '</p>' +
            (q.explanation ? '<p class="feedback__note">' + esc(q.explanation) + '</p>' : '') +
            '</div>' +
            '<div class="q-actions"><span class="q-actions__left">主观题按自评记录</span>' +
              '<button class="btn btn--primary" type="button" data-action="next-question">' + (session.idx + 1 >= total ? '查看本轮结果 →' : '下一题 →') + '</button>' +
            '</div>';
        }
      }
    }
    return '<div class="session-page">' +
      '<div class="session-top">' +
        '<button class="btn btn--ghost btn--sm" type="button" data-action="exit-session">← 退出</button>' +
        '<div class="session-title">' + esc((subject ? subject.code : q.subject) + ' · ' + (subject ? subject.name : '练习')) + '<small>' + esc(q.type) + '</small></div>' +
        '<div class="session-progress">第 ' + (session.idx + 1) + ' / ' + total + ' 题</div>' +
      '</div>' +
      '<div class="session-bar">' + progressBar(percent(progress, total), 'progress-bar--thin') + '</div>' +
      '<article class="question-card card">' +
        '<div class="q-meta"><span class="tag tag--type">' + esc(q.type) + '</span><span class="q-meta__point">' + esc(pointName) + '</span><span>' + esc(q.difficulty || '') + '</span></div>' +
        '<div class="q-stem">' + esc(q.stem) + '</div>' +
        answerArea +
      '</article>' +
      '<p class="q-hint" style="text-align:center;margin-top:18px">你的每一次作答都会更新掌握度与错题本 · 进度保存在当前浏览器</p>' +
    '</div>';
  }
  function sessionSummaryHtml() {
    const total = session.queue.length;
    const correct = session.answers.filter(function (answer) { return answer.correct; }).length;
    const wrongIds = session.answers.filter(function (answer) { return !answer.correct; }).map(function (answer) { return answer.qid; });
    const accuracy = percent(correct, total);
    const minutes = Math.max(1, Math.round((Date.now() - session.startedAt) / 60000));
    const backLabel = session.returnTo === 'knowledge' ? '返回知识体系' : session.returnTo === 'lectures' ? '返回精讲' : session.returnTo === 'guides' ? '返回模块导读' : session.returnTo === 'wrong' ? '返回错题本' : session.returnTo === 'home' ? '回学习台' : '返回刷题';
    const backHash = session.returnTo === 'lectures'
      ? '#/lectures' + (session.lectureId ? '?lesson=' + encodeURIComponent(session.lectureId) : '')
      : session.returnTo === 'guides'
        ? '#/guides' + (session.guideId ? '?module=' + encodeURIComponent(session.guideId) : '')
        : '#/' + (session.returnTo || 'practice');
    const lead = correct === total ? '这一组全部答对。保持节奏，把这份手感带到下一组。' : accuracy >= 80 ? '整体状态不错。把错题背后的考点再扫一遍，比立刻开新题更值。' : '别急着刷新题。先把错题回到考点重学，隔一会儿再做一次。';
    const wrongList = wrongIds.length ? '<div class="summary-list"><h3>本轮错题</h3>' + wrongIds.map(function (id) {
      const q = QUESTION_BY_ID[id];
      const meta = q ? POINT_META[q.pointId] : null;
      if (!q) return '';
      return '<div class="summary-row"><span class="summary-row__tag">' + esc(q.type) + '</span><span class="summary-row__text">' + esc(meta ? meta.point.name + ' · ' + q.stem : q.stem) + '</span></div>';
    }).join('') + '</div>' : '';
    return '<div class="session-summary card">' +
      '<p class="eyebrow">SESSION COMPLETE</p>' +
      '<h1>' + (correct === total ? '全对，<em>漂亮。</em>' : '答对 <em>' + correct + '</em> / ' + total) + '</h1>' +
      '<p class="session-summary__lead">' + esc(lead) + '</p>' +
      '<div class="summary-stats">' +
        '<div class="summary-stat"><strong>' + accuracy + '%</strong><span>正确率</span></div>' +
        '<div class="summary-stat"><strong>' + wrongIds.length + '</strong><span>错题</span></div>' +
        '<div class="summary-stat"><strong>' + minutes + ' 分钟</strong><span>本轮用时</span></div>' +
      '</div>' +
      '<div class="summary-actions">' +
        '<a class="btn btn--primary" href="' + backHash + '" data-action="session-return">' + backLabel + '</a>' +
        (wrongIds.length ? '<button class="btn btn--ghost" type="button" data-action="session-retry-wrong">重做本轮错题</button>' : '') +
        '<a class="btn btn--ghost" href="#/home">回学习台</a>' +
      '</div>' +
      wrongList +
    '</div>';
  }
  function chooseOption(index) {
    const q = currentQuestion();
    if (!session || !q || q.type !== '单选' || session.ui.submitted) return;
    if (index < 0 || index >= (q.options || []).length) return;
    session.ui.selected = index;
    renderSessionPage();
  }
  function submitCurrentMcq() {
    const q = currentQuestion();
    if (!session || !q || q.type !== '单选' || session.ui.submitted || session.ui.selected == null) return;
    recordCurrentAnswer(session.ui.selected === q.answer);
    renderSessionPage();
  }
  function revealCurrentSubjective() {
    if (!session || session.ui.submitted) return;
    session.ui.revealed = true;
    renderSessionPage();
  }
  function selfAssess(correct) {
    const q = currentQuestion();
    if (!session || !q || session.ui.submitted || !session.ui.revealed) return;
    recordCurrentAnswer(correct === true);
    renderSessionPage();
  }
  function nextQuestion() {
    if (!session || !session.ui.submitted) return;
    session.idx += 1;
    if (session.idx >= session.queue.length) {
      session.done = true;
    } else {
      session.ui = { selected: null, submitted: false, correct: null, revealed: false };
    }
    renderSessionPage();
    window.scrollTo({ top: 0, behavior: 'auto' });
  }
  function retryWrongFromSession() {
    if (!session) return;
    const wrongIds = session.answers.filter(function (answer) { return !answer.correct; }).map(function (answer) { return answer.qid; });
    if (!wrongIds.length) return;
    session.queue = wrongIds;
    session.idx = 0;
    session.answers = [];
    session.done = false;
    session.ui = { selected: null, submitted: false, correct: null, revealed: false };
    renderSessionPage();
    window.scrollTo({ top: 0, behavior: 'auto' });
  }
  function exitSession() {
    if (!session) {
      navigate('practice');
      return;
    }
    let target = session.returnTo || 'practice';
    const lectureId = session.lectureId;
    const guideId = session.guideId;
    session = null;
    if (target === 'lectures') target = 'lectures' + (lectureId ? '?lesson=' + encodeURIComponent(lectureId) : '');
    if (target === 'guides') target = 'guides' + (guideId ? '?module=' + encodeURIComponent(guideId) : '');
    navigate(target);
  }

  // ---------------------------------------------------------------------------
  // Wrong book
  // ---------------------------------------------------------------------------
  function wrongQuestionList() {
    return Object.keys(state.wrong)
      .map(function (id) { return QUESTION_BY_ID[id]; })
      .filter(Boolean)
      .sort(function (a, b) {
        const at = state.wrong[a.id] ? state.wrong[a.id].ts : 0;
        const bt = state.wrong[b.id] ? state.wrong[b.id].ts : 0;
        return bt - at;
      });
  }
  function filteredWrongQuestions() {
    const all = wrongQuestionList();
    if (ui.wrong.filter === 'all') return all;
    return all.filter(function (q) {
      const meta = POINT_META[q.pointId];
      return meta && meta.subjectId === ui.wrong.filter;
    });
  }
  function wrongCardHtml(q) {
    const meta = POINT_META[q.pointId];
    const subject = meta ? meta.subject : SUBJECT_BY_CODE[q.subject];
    const wrong = state.wrong[q.id] || {};
    return '<article class="wrong-card card">' +
      '<div class="wrong-card__meta"><span class="tag">' + esc(q.type) + '</span><span>' + esc((subject ? subject.code : q.subject) + ' · ' + (subject ? subject.name : '')) + '</span><span>·</span><span class="wrong-card__point">' + esc(meta ? meta.point.name : '未关联考点') + '</span><span>· ' + (wrong.count || 1) + ' 次</span></div>' +
      '<div class="wrong-card__stem">' + esc(truncate(q.stem, 460)) + '</div>' +
      '<div class="wrong-card__actions">' +
        '<button class="btn btn--primary btn--sm" type="button" data-action="start-wrong-question" data-id="' + esc(q.id) + '">重做此题</button>' +
        '<button class="btn btn--ghost btn--sm" type="button" data-action="remove-wrong" data-id="' + esc(q.id) + '">移出错题本</button>' +
      '</div>' +
    '</article>';
  }
  function renderWrongPage() {
    app.innerHTML = viewWrong();
    updateNav('wrong');
  }
  function viewWrong() {
    const all = wrongQuestionList();
    const list = filteredWrongQuestions();
    const filterChips = [['all', '全部']].concat(SUBJECTS.map(function (subject) { return [subject.id, subject.code + ' ' + subject.short]; }));
    return pageHead('WRONG BOOK', '错题不是耻辱，<em>是下一次做对的路线。</em>', '答错自动进入错题本，答对后自动移出。也可以手动移出已经确认掌握的题目。建议先回考点看核心要点，再回来重做。') +
      '<div class="filter-bar">' +
        '<div class="chip-row">' + filterChips.map(function (pair) {
          const active = ui.wrong.filter === pair[0];
          return '<button class="chip' + (active ? ' is-active' : '') + '" type="button" data-action="select-wrong-filter" data-filter="' + pair[0] + '">' + esc(pair[1]) + '</button>';
        }).join('') + '</div>' +
        '<span class="filter-bar__meta">共 ' + list.length + ' 道错题</span>' +
        (list.length ? '<div class="filter-bar__actions"><button class="btn btn--primary btn--sm" type="button" data-action="start-wrong-all">重做当前筛选（' + list.length + '）</button></div>' : '') +
      '</div>' +
      (list.length ? '<div class="wrong-list">' + list.map(wrongCardHtml).join('') + '</div>' :
        '<div class="card" style="margin-top:16px">' + emptyState('清', all.length ? '当前筛选下没有错题' : '错题本还是空的', all.length ? '换一个科目筛选，或查看全部错题。' : '去刷一组题，答错的题会出现在这里。答对后自动移出。', '<a class="btn btn--primary btn--sm" href="#/practice">去刷题</a>') + '</div>') +
      '<p class="q-hint" style="margin-top:18px">已掌握指：该考点对应单选最近一次答对，且没有未订正的错题；你在考点详情里也可以手动标记。</p>';
  }

  // ---------------------------------------------------------------------------
  // Stats
  // ---------------------------------------------------------------------------
  function activityDays(days) {
    const result = [];
    const now = new Date();
    const map = Object.create(null);
    for (let i = days - 1; i >= 0; i -= 1) {
      const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      const key = localDateKey(date);
      const item = { key: key, label: (date.getMonth() + 1) + '/' + date.getDate(), count: 0, isToday: i === 0 };
      result.push(item);
      map[key] = item;
    }
    for (const attempt of state.attempts) {
      const date = new Date(attempt.ts);
      const key = localDateKey(date);
      if (map[key]) map[key].count += 1;
    }
    return result;
  }
  function viewStats() {
    const stats = globalStats();
    const subjectStats = SUBJECTS.map(function (subject) { return { subject: subject, stats: subjectProgress(subject) }; });
    const days = activityDays(14);
    const maxCount = Math.max.apply(null, days.map(function (day) { return day.count; }).concat([1]));
    const chart = days.map(function (day) {
      const height = Math.max(3, Math.round((day.count / maxCount) * 100));
      return '<div class="chart__col" title="' + esc(day.label + ' · ' + day.count + ' 题') + '">' +
        '<span class="chart__count">' + (day.count || '') + '</span>' +
        '<div class="chart__bar' + (day.isToday ? ' is-today' : '') + '" style="height:' + height + 'px"></div>' +
        '<span class="chart__label">' + esc(day.label) + '</span>' +
      '</div>';
    }).join('');
    const recent = state.attempts.slice().sort(function (a, b) { return b.ts - a.ts; }).slice(0, 8);
    const recentHtml = recent.length ? recent.map(function (attempt) {
      const q = QUESTION_BY_ID[attempt.id];
      if (!q) return '';
      const meta = POINT_META[q.pointId];
      const subject = SUBJECT_BY_CODE[q.subject];
      return '<div class="attempt-item"><span class="attempt-item__mark' + (attempt.correct ? '' : ' is-wrong') + '">' + (attempt.correct ? '对' : '错') + '</span><span class="attempt-item__body">' + esc((meta ? meta.point.name : q.stem)) + '<span>' + esc((subject ? subject.code : q.subject) + ' · ' + q.type) + '</span></span><span class="attempt-item__time">' + esc(formatTime(attempt.ts)) + '</span></div>';
    }).join('') : '<div class="attempt-list"><div class="attempt-item"><span class="attempt-item__mark">—</span><span class="attempt-item__body">还没有作答记录</span></div></div>';
    return pageHead('LEARNING DATA', '看清自己走到哪，<em>再决定下一步往哪走。</em>', '这里只统计当前浏览器里的学习记录。数据用于复盘，不用来制造焦虑：已掌握考点、正确率、错题分布和最近 14 天练习节奏。') +
      '<div class="stats-grid">' +
        '<div class="stat-panel card"><div class="stat-panel__value">' + stats.mastered + '<small>/ ' + TOTAL_POINTS + '</small></div><div class="stat-panel__label">已掌握考点</div></div>' +
        '<div class="stat-panel card"><div class="stat-panel__value">' + stats.attempted + '<small>/ ' + TOTAL_QUESTIONS + '</small></div><div class="stat-panel__label">已练题目</div></div>' +
        '<div class="stat-panel card"><div class="stat-panel__value">' + stats.accuracy + '<small>%</small></div><div class="stat-panel__label">累计正确率</div></div>' +
        '<div class="stat-panel card"><div class="stat-panel__value">' + stats.wrong + '<small>题</small></div><div class="stat-panel__label">当前错题</div></div>' +
      '</div>' +
      '<section class="stats-section"><h2>三科进度</h2><div class="subject-stat-grid">' + subjectStats.map(function (item) {
        const s = item.stats;
        const subject = item.subject;
        return '<article class="subject-stat card"><div class="subject-stat__head"><strong>' + esc(subject.code + ' · ' + subject.name) + '</strong><span>' + subject._pointCount + ' 考点</span></div>' +
          '<div class="subject-stat__value">' + s.mastered + '<small>/ ' + s.pointTotal + ' 已掌握</small></div>' +
          '<div class="subject-stat__bar">' + progressBar(percent(s.mastered, s.pointTotal), 'progress-bar--green') + '</div>' +
          '<div class="subject-stat__meta"><span>已做 ' + s.attempted + '/' + s.questionTotal + ' 题</span><span>正确率 ' + s.accuracy + '%</span><span>错题 ' + s.wrong + '</span></div>' +
        '</article>';
      }).join('') + '</div></section>' +
      '<section class="stats-section"><h2>模块掌握度</h2><div class="module-progress-list card">' + SUBJECTS.map(function (subject) {
        return subject.modules.map(function (module) {
          const metas = POINTS_BY_MODULE[module.id] || [];
          const mastered = metas.filter(function (meta) { return pointIsMastered(meta.pointId); }).length;
          return '<div class="module-progress"><div class="module-progress__head"><span>' + esc(subject.code + ' · ' + module.name) + '</span><span>' + mastered + '/' + metas.length + ' 考点</span></div>' + progressBar(percent(mastered, metas.length), 'progress-bar--green') + '</div>';
        }).join('');
      }).join('') + '</div></section>' +
      '<section class="stats-section"><h2>最近 14 天练习</h2><div class="chart-panel card"><div class="chart">' + chart + '</div><p class="chart-panel__meta">柱高按每日作答次数计算；空白代表当天还没有作答。今天已作答 ' + stats.attempts + ' 次累计中的一部分。</p></div></section>' +
      '<section class="stats-section"><h2>最近作答</h2><div class="attempt-list card">' + recentHtml + '</div></section>' +
      '<section class="stats-section"><h2>数据管理</h2><div class="card" style="padding:18px 20px"><p class="practice-note">学习记录保存在当前浏览器。换设备或清理浏览器数据前，建议先导出备份。</p><div class="stats-actions"><button class="btn btn--primary btn--sm" type="button" data-action="open-settings">导出 / 导入 / 清空</button><a class="btn btn--ghost btn--sm" href="#/practice">去刷题</a></div></div></section>';
  }

  // ---------------------------------------------------------------------------
  // Settings modal
  // ---------------------------------------------------------------------------
  function openSettings() {
    lastFocusedElement = document.activeElement;
    modalOpen = true;
    document.body.style.overflow = 'hidden';
    const root = document.getElementById('modal-root');
    const stats = globalStats();
    root.innerHTML = '<div class="modal-backdrop">' +
      '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="settings-title" data-modal-panel>' +
        '<div class="modal__head"><div><h2 class="modal__title" id="settings-title">数据与设置</h2><p class="modal__subtitle">学习记录只保存在当前浏览器（localStorage），不会上传到服务器。</p></div><button class="modal__close" type="button" data-action="close-settings" aria-label="关闭">×</button></div>' +
        '<div class="modal__body">' +
          '<p>换设备、清理浏览器缓存或使用无痕模式前，先导出记录。导入时会覆盖当前学习记录。</p>' +
          '<div class="data-summary"><div><strong>' + stats.mastered + '</strong><span>已掌握考点</span></div><div><strong>' + stats.attempted + '</strong><span>已练题目</span></div><div><strong>' + stats.wrong + '</strong><span>当前错题</span></div></div>' +
          '<div class="modal__actions">' +
            '<button class="btn btn--primary btn--sm" type="button" data-action="export-data">导出记录（JSON）</button>' +
            '<label class="btn btn--ghost btn--sm" for="import-file">导入记录</label>' +
            '<input class="modal__file" id="import-file" type="file" accept="application/json,.json">' +
            '<button class="btn btn--ghost btn--sm" type="button" data-action="close-settings">关闭</button>' +
          '</div>' +
          '<p class="modal__hint">导出文件包含已掌握的考点、作答记录、错题和最近科目选择。</p>' +
          '<div class="modal__danger"><button class="btn btn--ghost btn--sm" type="button" data-action="reset-data">清空全部学习记录</button></div>' +
        '</div>' +
      '</div>' +
    '</div>';
    const closeButton = root.querySelector('.modal__close');
    if (closeButton) closeButton.focus();
  }
  function closeSettings() {
    if (!modalOpen) return;
    modalOpen = false;
    document.body.style.overflow = '';
    const root = document.getElementById('modal-root');
    if (root) root.innerHTML = '';
    if (lastFocusedElement && typeof lastFocusedElement.focus === 'function') lastFocusedElement.focus();
  }
  function exportData() {
    const payload = { app: '教资学练', exportedAt: new Date().toISOString(), state: state };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = '教资学练-学习记录-' + localDateKey(new Date()) + '.json';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    toast('已导出学习记录');
  }
  function importData(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function () {
      try {
        const parsed = JSON.parse(String(reader.result));
        state = normalizeState(parsed);
        saveState();
        session = null;
        closeSettings();
        toast('学习记录已导入');
        navigate('home');
      } catch (error) {
        toast('导入失败：文件不是有效的学习记录 JSON');
      }
    };
    reader.onerror = function () { toast('读取文件失败，请重试'); };
    reader.readAsText(file);
  }
  function resetData() {
    if (!window.confirm('确定清空全部学习记录吗？此操作不可撤销。')) return;
    state = defaultState();
    saveState();
    session = null;
    closeSettings();
    toast('学习记录已清空');
    navigate('home');
  }

  // ---------------------------------------------------------------------------
  // Toast, nav, routing
  // ---------------------------------------------------------------------------
  let toastTimer = null;
  function toast(message) {
    let node = document.querySelector('.toast');
    if (!node) {
      node = document.createElement('div');
      node.className = 'toast';
      node.setAttribute('role', 'status');
      document.body.appendChild(node);
    }
    node.textContent = message;
    requestAnimationFrame(function () { node.classList.add('is-visible'); });
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      node.classList.remove('is-visible');
      setTimeout(function () { if (node && node.parentNode) node.parentNode.removeChild(node); }, 250);
    }, 2400);
  }

  function parseRoute() {
    const raw = (location.hash || '#/home').replace(/^#\/?/, '');
    return raw.split('?')[0] || 'home';
  }
  function navigate(route) {
    if (location.hash === '#/' + route) render();
    else location.hash = '#/' + route;
  }
  function updateNav(route) {
    const navRoute = route === 'lectures' || route === 'guides' ? 'knowledge' : route;
    document.querySelectorAll('[data-nav]').forEach(function (link) {
      const active = link.getAttribute('data-nav') === navRoute;
      link.classList.toggle('is-active', active);
      if (active) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
  }
  function render() {
    let route = parseRoute();
    if (!['home', 'knowledge', 'lectures', 'guides', 'practice', 'session', 'wrong', 'stats'].includes(route)) {
      location.replace('#/home');
      return;
    }
    if (route === 'session' && !session) {
      location.replace('#/practice');
      return;
    }
    if (route !== 'session' && session) session = null;
    currentRoute = route;

    if (route === 'home') app.innerHTML = viewHome();
    else if (route === 'knowledge') {
      ensureKnowledgeSelection();
      app.innerHTML = viewKnowledge();
    } else if (route === 'lectures') {
      renderLecturePage();
    } else if (route === 'guides') {
      renderGuidesPage();
    } else if (route === 'practice') {
      ensurePracticeSelection();
      app.innerHTML = viewPractice();
    } else if (route === 'session') {
      renderSessionPage();
    } else if (route === 'wrong') {
      app.innerHTML = viewWrong();
    } else if (route === 'stats') {
      app.innerHTML = viewStats();
    }
    updateNav(route);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }
  function ensureKnowledgeSelection() {
    const subject = getSubject(ui.knowledge.subjectId);
    if (!subject) return;
    ui.knowledge.subjectId = subject.id;
    let module = subject.modules.find(function (item) { return item.id === ui.knowledge.moduleId; });
    if (!module) module = subject.modules[0] || null;
    ui.knowledge.moduleId = module ? module.id : null;
    let meta = ui.knowledge.pointId ? POINT_META[ui.knowledge.pointId] : null;
    if (!meta || meta.subjectId !== subject.id) {
      const first = (module && POINTS_BY_MODULE[module.id] && POINTS_BY_MODULE[module.id][0]) || subjectPointMetas(subject.id)[0] || null;
      meta = first;
      if (first) {
        ui.knowledge.moduleId = first.moduleId;
        ui.knowledge.pointId = first.pointId;
      } else {
        ui.knowledge.pointId = null;
      }
    } else if (meta.moduleId !== ui.knowledge.moduleId) {
      ui.knowledge.moduleId = meta.moduleId;
    }
  }

  // ---------------------------------------------------------------------------
  // Event handling
  // ---------------------------------------------------------------------------
  function handleClick(event) {
    if (event.target.classList && event.target.classList.contains('modal-backdrop')) {
      closeSettings();
      return;
    }
    const target = event.target.closest('[data-action]');
    if (!target) return;
    const action = target.getAttribute('data-action');

    if (action === 'open-settings') { openSettings(); return; }
    if (action === 'close-settings') { closeSettings(); return; }
    if (action === 'export-data') { exportData(); return; }
    if (action === 'reset-data') { resetData(); return; }

    if (action === 'lecture-scroll' || action === 'guide-scroll') {
      const targetId = target.getAttribute('data-target');
      const node = targetId ? document.getElementById(targetId) : null;
      if (node) node.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    if (action === 'select-catalog-subject') {
      const context = target.getAttribute('data-context');
      const subjectId = target.getAttribute('data-subject') || 'all';
      if (context === 'lectures') {
        ui.lectures.subjectId = subjectId;
        ui.lectures.moduleId = 'all';
        renderLecturePage();
      } else if (context === 'guides') {
        ui.guides.subjectId = subjectId;
        renderGuidesPage();
      }
      return;
    }
    if (action === 'reset-lecture-filters') {
      ui.lectures.subjectId = 'all';
      ui.lectures.moduleId = 'all';
      renderLecturePage();
      return;
    }
    if (action === 'open-guide-module') {
      const moduleId = target.getAttribute('data-module');
      const meta = (POINTS_BY_MODULE[moduleId] || [])[0] || null;
      if (!meta) return;
      ui.knowledge.subjectId = meta.subjectId;
      ui.knowledge.moduleId = meta.moduleId;
      ui.knowledge.pointId = meta.pointId;
      ui.knowledge.status = 'all';
      ui.knowledge.search = '';
      setLastSubject(meta.subjectId);
      navigate('knowledge');
      return;
    }
    if (action === 'practice-module') {
      const moduleId = target.getAttribute('data-module');
      const ids = (QUESTIONS_BY_MODULE[moduleId] || []).map(function (q) { return q.id; });
      if (!ids.length) { toast('这个模块暂时没有可练习的题目'); return; }
      startSession(ids, { origin: 'guide', returnTo: 'guides', guideId: guideIdFromHash() || null });
      return;
    }
    if (action === 'lecture-check-option') {
      if (ui.lectures.submitted) return;
      const lecture = LECTURE_BY_ID[ui.lectures.lessonId];
      const check = lecture ? (lecture.sections || []).find(function (section) { return section.kind === 'check'; }) : null;
      const q = check ? QUESTION_BY_ID[check.questionId] : null;
      if (!q) return;
      const index = Number(target.getAttribute('data-index'));
      if (!Number.isInteger(index) || index < 0 || index >= (q.options || []).length) return;
      ui.lectures.selected = index;
      renderLecturePage();
      return;
    }
    if (action === 'lecture-check-submit') {
      if (ui.lectures.selected == null) return;
      ui.lectures.submitted = true;
      renderLecturePage();
      return;
    }
    if (action === 'lecture-check-reset') {
      ui.lectures.selected = null;
      ui.lectures.submitted = false;
      renderLecturePage();
      return;
    }
    if (action === 'open-lecture-point') {
      const pointId = target.getAttribute('data-point');
      const meta = pointId ? POINT_META[pointId] : null;
      if (!meta) return;
      ui.knowledge.subjectId = meta.subjectId;
      ui.knowledge.moduleId = meta.moduleId;
      ui.knowledge.pointId = pointId;
      ui.knowledge.status = 'all';
      ui.knowledge.search = '';
      setLastSubject(meta.subjectId);
      navigate('knowledge');
      return;
    }

    if (action === 'select-subject') {
      const context = target.getAttribute('data-context');
      const subjectId = target.getAttribute('data-subject');
      if (context === 'knowledge') {
        setKnowledgeSubject(subjectId);
        renderKnowledgePage();
      } else if (context === 'practice') {
        setPracticeSubject(subjectId);
        renderPracticePage();
      }
      return;
    }
    if (action === 'go-subject') {
      const view = target.getAttribute('data-view');
      const subjectId = target.getAttribute('data-subject');
      if (view === 'knowledge') {
        setKnowledgeSubject(subjectId);
        navigate('knowledge');
      } else {
        setPracticeSubject(subjectId);
        navigate('practice');
      }
      return;
    }
    if (action === 'status-filter') {
      ui.knowledge.status = target.getAttribute('data-status') || 'all';
      syncKnowledgeToStatus();
      renderKnowledgeContent();
      document.querySelectorAll('.segmented [data-action="status-filter"]').forEach(function (button) {
        const active = button.getAttribute('data-status') === ui.knowledge.status;
        button.classList.toggle('is-active', active);
        button.setAttribute('aria-pressed', String(active));
      });
      return;
    }
    if (action === 'clear-search') {
      ui.knowledge.search = '';
      const input = document.getElementById('knowledge-search');
      if (input) input.value = '';
      syncKnowledgeToStatus();
      renderKnowledgeContent();
      return;
    }
    if (action === 'reset-knowledge-filters') {
      ui.knowledge.status = 'all';
      ui.knowledge.search = '';
      const input = document.getElementById('knowledge-search');
      if (input) input.value = '';
      syncKnowledgeToStatus();
      renderKnowledgeContent();
      renderKnowledgePage();
      return;
    }
    if (action === 'select-module') {
      const moduleId = target.getAttribute('data-module');
      ui.knowledge.moduleId = moduleId;
      const subject = getSubject(ui.knowledge.subjectId);
      const module = subject ? subject.modules.find(function (item) { return item.id === moduleId; }) : null;
      if (module) {
        const visible = (POINTS_BY_MODULE[module.id] || []).filter(function (meta) { return ui.knowledge.status === 'all' || pointStatus(meta.pointId) === ui.knowledge.status; });
        ui.knowledge.pointId = visible[0] ? visible[0].pointId : null;
      }
      renderKnowledgeContent();
      return;
    }
    if (action === 'select-point') {
      ui.knowledge.pointId = target.getAttribute('data-point');
      const meta = ui.knowledge.pointId ? POINT_META[ui.knowledge.pointId] : null;
      if (meta) ui.knowledge.moduleId = meta.moduleId;
      renderKnowledgeContent();
      return;
    }
    if (action === 'select-search-result') {
      const pointId = target.getAttribute('data-point');
      const meta = pointId ? POINT_META[pointId] : null;
      if (meta) {
        ui.knowledge.subjectId = meta.subjectId;
        ui.knowledge.moduleId = meta.moduleId;
        ui.knowledge.pointId = pointId;
        ui.knowledge.search = '';
        ui.knowledge.status = 'all';
        setLastSubject(meta.subjectId);
        renderKnowledgePage();
      }
      return;
    }
    if (action === 'start-point-practice') {
      const pointId = target.getAttribute('data-point');
      const ids = (QUESTIONS_BY_POINT[pointId] || []).map(function (q) { return q.id; });
      const meta = POINT_META[pointId];
      if (meta) setLastSubject(meta.subjectId);
      if (currentRoute === 'lectures' && ui.lectures.lessonId) {
        startSession(ids, { origin: 'lecture', returnTo: 'lectures', lectureId: ui.lectures.lessonId });
      } else {
        startSession(ids, { origin: 'knowledge', returnTo: 'knowledge' });
      }
      return;
    }
    if (action === 'toggle-mastered') {
      const pointId = target.getAttribute('data-point');
      if (!pointId || !POINT_META[pointId]) return;
      if (state.manualMastered[pointId]) delete state.manualMastered[pointId];
      else state.manualMastered[pointId] = true;
      saveState();
      renderKnowledgeContent();
      return;
    }
    if (action === 'select-type') {
      ui.practice.type = target.getAttribute('data-type') || '全部';
      renderPracticePage();
      return;
    }
    if (action === 'start-practice') {
      const mode = target.getAttribute('data-mode') || 'order';
      const ids = buildPracticeQueue(mode);
      startSession(ids, { origin: 'practice', returnTo: 'practice' });
      return;
    }
    if (action === 'start-today') {
      const q = dailyQuestion();
      if (q) startSession([q.id], { origin: 'home', returnTo: 'home' });
      return;
    }
    if (action === 'start-wrong-all') {
      const list = filteredWrongQuestions();
      if (!list.length) { toast('当前筛选下没有错题'); return; }
      startSession(list.map(function (q) { return q.id; }), { origin: 'wrong', returnTo: 'wrong' });
      return;
    }
    if (action === 'start-wrong-question') {
      const id = target.getAttribute('data-id');
      if (id) startSession([id], { origin: 'wrong', returnTo: 'wrong' });
      return;
    }
    if (action === 'remove-wrong') {
      const id = target.getAttribute('data-id');
      if (id) {
        delete state.wrong[id];
        saveState();
        renderWrongPage();
        toast('已移出错题本');
      }
      return;
    }
    if (action === 'select-wrong-filter') {
      ui.wrong.filter = target.getAttribute('data-filter') || 'all';
      renderWrongPage();
      return;
    }
    if (action === 'choose-option') {
      chooseOption(Number(target.getAttribute('data-index')));
      return;
    }
    if (action === 'submit-answer') { submitCurrentMcq(); return; }
    if (action === 'reveal-answer') { revealCurrentSubjective(); return; }
    if (action === 'self-assess') { selfAssess(target.getAttribute('data-correct') === 'true'); return; }
    if (action === 'next-question') { nextQuestion(); return; }
    if (action === 'exit-session') { exitSession(); return; }
    if (action === 'session-return') {
      session = null;
      return;
    }
    if (action === 'session-retry-wrong') { retryWrongFromSession(); return; }
  }

  document.addEventListener('click', handleClick);

  document.addEventListener('input', function (event) {
    if (event.target.id === 'knowledge-search') {
      ui.knowledge.search = event.target.value;
      renderKnowledgeContent();
      return;
    }
    if (event.target.id === 'answer-draft' && session) {
      const q = currentQuestion();
      if (q) session.drafts[q.id] = event.target.value;
    }
  });

  document.addEventListener('change', function (event) {
    if (event.target.id === 'practice-module') {
      ui.practice.moduleId = event.target.value;
      renderPracticePage();
      return;
    }
    if (event.target.id === 'lecture-module') {
      ui.lectures.moduleId = event.target.value || 'all';
      renderLecturePage();
      return;
    }
    if (event.target.id === 'import-file') {
      const file = event.target.files && event.target.files[0];
      event.target.value = '';
      importData(file);
    }
  });

  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && modalOpen) {
      closeSettings();
      return;
    }
    if (currentRoute !== 'session' || !session || session.done) return;
    const tag = event.target && event.target.tagName ? event.target.tagName : '';
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;
    const q = currentQuestion();
    if (!q) return;
    if (q.type === '单选') {
      if (!session.ui.submitted && ['1', '2', '3', '4'].includes(event.key)) {
        event.preventDefault();
        chooseOption(Number(event.key) - 1);
      } else if (!session.ui.submitted && event.key === 'Enter' && session.ui.selected != null) {
        event.preventDefault();
        submitCurrentMcq();
      } else if (session.ui.submitted && event.key === 'Enter') {
        event.preventDefault();
        nextQuestion();
      }
    }
  });

  window.addEventListener('hashchange', render);

  // ---------------------------------------------------------------------------
  // Boot
  // ---------------------------------------------------------------------------
  const initialSubject = SUBJECT_BY_ID[state.lastSubject] || SUBJECTS[0] || null;
  if (initialSubject) {
    ui.knowledge.subjectId = initialSubject.id;
    ui.practice.subjectId = initialSubject.id;
    resetKnowledgeSelection();
  }
  if (!location.hash) {
    location.replace('#/home');
  } else {
    render();
  }
})();
