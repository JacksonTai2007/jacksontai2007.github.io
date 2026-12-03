/* ============================================================
   app.js — 界面与交互
   零依赖、零构建。题库规范化与判分在 core.js（window.QuizCore）。
   ============================================================ */
(function () {
  "use strict";

  const C = window.QuizCore;
  const NS = "quizv3";              // 本机存储前缀；与同域名下的其他练习站互不干扰
  const APP_VERSION = "1.0";

  // 决赛知识问答环节的计分规则。现场以最新公告和主持人指示为准。
  const FINALS = {
    must: { name: "必答轮", right: 10, wrong: 0 },
    buzz: { name: "抢答轮", right: 10, wrong: -10 },
    pace: { official: { must: 30, buzz: 20 }, hard: { must: 20, buzz: 12 }, off: { must: 0, buzz: 0 } },
  };
  const SMART_ROUND = 20;

  /* ---------- 小工具 ---------- */
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ESC[c]);
  const pad = (n) => String(n).padStart(2, "0");
  const clamp = (lo, hi, v) => Math.min(hi, Math.max(lo, v));
  const toList = (v) => (Array.isArray(v) ? v.slice() : v == null ? [] : [v]);
  const plain = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  const dayKey = (d) => { d = d || new Date(); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); };
  const fmtDur = (s) => (s >= 60 ? Math.floor(s / 60) + " 分 " : "") + (s % 60) + " 秒";
  const fmtDate = (t) => { const d = new Date(t); return d.getMonth() + 1 + "/" + d.getDate(); };
  const signed = (n) => (n > 0 ? "+" + n : n < 0 ? "−" + Math.abs(n) : "+0");

  let storageWarned = false;
  const store = {
    get(k, d) { try { const v = localStorage.getItem(NS + ":" + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) {
      try { localStorage.setItem(NS + ":" + k, JSON.stringify(v)); }
      catch (e) { if (!storageWarned) { storageWarned = true; toast("无法保存进度：浏览器存储不可用"); } }
    },
    del(k) { try { localStorage.removeItem(NS + ":" + k); } catch (e) {} },
  };

  const ICONS = {
    list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    shuffle: '<path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/>',
    spark: '<path d="M12 2l2.4 6.6L21 11l-6.6 2.4L12 20l-2.4-6.6L3 11l6.6-2.4z"/>',
    xcircle: '<circle cx="12" cy="12" r="9"/><path d="M15 9l-6 6M9 9l6 6"/>',
    star: '<path d="M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4 6.1 20.5l1.2-6.5L2.5 9.4l6.6-.9z"/>',
    eye: '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6z"/><circle cx="12" cy="12" r="3"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    flag: '<path d="M5 21V4M5 4h12l-2 4 2 4H5"/>',
    check: '<path d="M20 6L9 17l-5-5"/>',
    cross: '<path d="M18 6L6 18M6 6l12 12"/>',
    chevR: '<path d="M9 18l6-6-6-6"/>',
    play: '<path d="M7 4l12 8-12 8z"/>',
  };
  const icon = (n) => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICONS[n] + "</svg>";

  /* ---------- 设置与动效偏好 ---------- */
  const DEFAULTS = { autoNext: "fast", shuffle: false, font: "md", motion: "auto", browseAnswers: true, finalsCount: 10, finalsPace: "official" };
  const settings = Object.assign({}, DEFAULTS, plain(store.get("settings", {})));
  const saveSettings = () => store.set("settings", settings);
  const reduceMq = window.matchMedia("(prefers-reduced-motion: reduce)");
  const motionOn = () => settings.motion === "on" || (settings.motion !== "off" && !reduceMq.matches);
  function applySettings() {
    document.documentElement.dataset.font = settings.font;
    document.documentElement.dataset.motion = motionOn() ? "on" : "off";
  }
  if (reduceMq.addEventListener) reduceMq.addEventListener("change", applySettings);

  /* ---------- 状态 ---------- */
  let banksIndex = [], defaultBank = null;
  let bank = null, qById = new Map();
  let records = {}, progress = {}, exams = [], days = {};
  let scope = { lessons: [], types: [] };
  let session = null;
  let current = "home";

  const bkey = (name) => bank.id + ":" + name;
  const saveRecords = () => store.set(bkey("records"), records);
  const saveProgress = () => store.set(bkey("progress"), progress);
  const saveExams = () => store.set(bkey("exams"), exams);
  const saveDays = () => store.set(bkey("days"), days);
  const saveScope = () => store.set(bkey("scope"), scope);
  const rec = (id) => records[id] || (records[id] = C.newRecord());

  function loadState() {
    records = C.sanitizeRecords(store.get(bkey("records"), {}), new Set(qById.keys()));
    progress = plain(store.get(bkey("progress"), {}));
    const ex = store.get(bkey("exams"), []);
    exams = Array.isArray(ex) ? ex.filter((e) => e && Number.isFinite(e.score) && Number.isFinite(e.max)).slice(-30) : [];
    days = {};
    const rawDays = plain(store.get(bkey("days"), {}));
    Object.keys(rawDays).forEach((k) => { if (Number.isFinite(rawDays[k]) && rawDays[k] > 0) days[k] = rawDays[k]; });
    scope = cleanScope(store.get(bkey("scope"), {}));
  }
  function cleanScope(s) {
    s = plain(s);
    const lessonKeys = bank.lessons.map((l) => l.key);
    let lessons = toList(s.lessons).filter((k) => lessonKeys.includes(k));
    let types = toList(s.types).filter((t) => bank.types.includes(t));
    lessons = lessonKeys.filter((k) => lessons.includes(k));
    types = bank.types.filter((t) => types.includes(t));
    if (lessons.length === lessonKeys.length) lessons = [];      // 全选等于不限制
    if (types.length === bank.types.length) types = [];
    return { lessons, types };
  }

  /* ---------- 题库载入 ---------- */
  async function fetchJson(url) {
    const r = await fetch(url, { cache: "no-cache" });
    if (!r.ok) throw new Error("HTTP " + r.status + "（" + url + "）");
    return r.json();
  }
  async function loadIndex() {
    let idx = {};
    try { idx = plain(await fetchJson("./data/index.json")); } catch (e) { /* 没有清单时仍可只用导入的题库 */ }
    banksIndex = toList(idx.banks).filter((b) => b && b.id && b.file);
    defaultBank = idx.defaultBank || (banksIndex[0] && banksIndex[0].id) || null;
    const custom = plain(store.get("customBanks", {}));
    Object.keys(custom).forEach((id) => banksIndex.push({ id, custom: true, title: custom[id].title, short: custom[id].short, count: custom[id].count }));
  }
  async function loadBank(id) {
    const entry = banksIndex.find((b) => b.id === id) || banksIndex.find((b) => b.id === defaultBank) || banksIndex[0];
    if (!entry) throw new Error("找不到任何题库（data/index.json）");
    let raw, meta = entry;
    if (entry.custom) raw = plain(store.get("customBanks", {})[entry.id]).data;
    else {
      raw = await fetchJson("./data/" + entry.file);
      if (entry.notesFile) {
        try { meta = Object.assign({}, entry, { notes: plain(await fetchJson("./data/" + entry.notesFile)) }); }
        catch (e) { console.warn("备注文件载入失败", e); }
      }
    }
    const next = C.normalizeBank(raw, meta);
    next.id = entry.id; next.custom = !!entry.custom;
    if (next.issues.length) console.warn("题库里有 " + next.issues.length + " 道题无效，已跳过", next.issues);
    bank = next;
    qById = new Map(bank.questions.map((q) => [q.id, q]));
    searchCache = new Map();
    loadState();
    store.set("lastBank", bank.id);
    document.title = bank.short + " · 题库练习";
  }

  const lessonShort = (key) => (/^\d+$/.test(key) ? "第 " + key + " 课" : key);
  function lessonFull(key) {
    const l = bank.lessons.find((x) => x.key === key);
    return lessonShort(key) + (l && l.title ? " · " + l.title : "");
  }
  function scopeText(sc) {
    const parts = [];
    if (bank.lessons.length) {
      if (!sc.lessons.length) parts.push("全部课次");
      else if (sc.lessons.every((k) => /^\d+$/.test(k))) parts.push("第 " + sc.lessons.join("、") + " 课");
      else parts.push(sc.lessons.join("、"));
    }
    parts.push(sc.types.length ? sc.types.map((t) => C.TYPE_LABEL[t]).join("、") : "全部题型");
    return parts.join(" · ");
  }
  const scoped = (sc) => bank.questions.filter((q) => C.inScope(q, sc || scope));
  const scopeIsSet = () => scope.lessons.length > 0 || scope.types.length > 0;

  /* ---------- 浏览器历史：让返回键回到首页，而不是直接离开网站 ----------
     历史只有两层：首页；首页之上的一层（任何子画面，或首页上打开的对话框）。
     界面每次变化后调用 syncLayer()，由 reconcile() 把历史推到界面需要的那一层。 */
  let wantSub = false, traversing = false;
  const atSub = () => !!(history.state && history.state.quiz === "sub");
  function reconcile() {
    if (traversing) return;
    try {
      if (wantSub && !atSub()) history.pushState({ quiz: "sub" }, "");
      else if (!wantSub && atSub()) {
        traversing = true; history.back();
        setTimeout(() => { if (traversing) { traversing = false; reconcile(); } }, 800);
      }
    } catch (e) { traversing = false; }
  }
  function syncLayer() { wantSub = current !== "home" || modalOpen; reconcile(); }
  window.addEventListener("popstate", () => {
    if (traversing) { traversing = false; reconcile(); return; }
    if (atSub() || !wantSub) return;
    // 使用者按了返回键：先关最上面的一层
    if (modalOpen) closeModal(false);
    else if (sheetOpen) { closeSheet(); syncLayer(); }
    else if (current === "practice") exitPractice();
    else goHome();
  });

  /* ---------- 画面切换 ---------- */
  const screens = { home: $("#screen-home"), practice: $("#screen-practice"), result: $("#screen-result"), browse: $("#screen-browse") };
  function show(name) {
    Object.keys(screens).forEach((k) => { screens[k].hidden = k !== name; });
    const el = screens[name];
    current = name; document.body.dataset.screen = name;
    document.body.dataset.finals = name === "practice" && session && session.finals ? "1" : "0";
    el.classList.remove("enter"); void el.offsetWidth; el.classList.add("enter");
    window.scrollTo(0, 0);
    syncLayer();
  }

  /* ---------- 提示条 ---------- */
  let toastTimer = 0;
  function toast(msg, ms) {
    const t = $("#toast"); if (!t) return;
    const host = modalOpen ? $("#modal") : document.body;      // 对话框在顶层，提示条要放进去才不会被遮住
    if (t.parentNode !== host) host.appendChild(t);
    t.textContent = msg; t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), ms || 2300);
  }
  const announce = (msg) => { const l = $("#live"); if (l) l.textContent = msg; };

  /* ---------- 对话框（原生 dialog：自带焦点圈定与 Esc） ---------- */
  const modal = $("#modal"), modalBox = $("#modal-content");
  let modalOpen = false, modalResolve = null, modalClick = null, modalAfter = null;
  function openModal(html, onClick, onClose) {
    if (modalOpen) settleModal(false);
    modalBox.innerHTML = html; modalClick = onClick || null; modalAfter = onClose || null; modalOpen = true;
    if (!modal.open) { if (typeof modal.showModal === "function") modal.showModal(); else modal.setAttribute("open", ""); }
    modalBox.scrollTop = 0;
    const f = modalBox.querySelector("[data-autofocus]");
    if (f) f.focus();
    syncLayer();
  }
  function settleModal(result) {
    const r = modalResolve, after = modalAfter;
    modalResolve = null; modalAfter = null; modalClick = null;
    if (after) after();
    if (r) r(!!result);
  }
  function closeModal(result) {
    if (!modalOpen) return;
    modalOpen = false;
    if (modal.open && typeof modal.close === "function") modal.close(); else modal.removeAttribute("open");
    const t = $("#toast"); if (t.parentNode !== document.body) document.body.appendChild(t);
    syncLayer();
    settleModal(result);
  }
  function ask(title, text, okLabel, cancelLabel) {
    return new Promise((res) => {
      openModal("<h2>" + esc(title) + "</h2><p>" + esc(text) + '</p><div class="btn-row"><button class="btn" type="button" data-close="0">' + esc(cancelLabel || "取消") +
        '</button><button class="btn primary" type="button" data-close="1" data-autofocus>' + esc(okLabel || "确定") + "</button></div>");
      modalResolve = res;
    });
  }
  const closeBtn = '<button class="icon-btn small" type="button" data-close="0" aria-label="关闭">×</button>';
  const seg = (key, value, opts) => '<div class="seg sm" data-key="' + key + '">' +
    opts.map((o) => '<button type="button" data-v="' + o.v + '" aria-pressed="' + (String(value) === String(o.v)) + '">' + o.l + "</button>").join("") + "</div>";
  function segValue(e) {
    const b = e.target.closest(".seg[data-key] button"); if (!b) return null;
    let v = b.dataset.v;
    if (v === "true") v = true; else if (v === "false") v = false; else if (/^-?\d+$/.test(v)) v = +v;
    $$("button", b.parentElement).forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    return { key: b.parentElement.dataset.key, value: v };
  }

  /* ============================================================
     首页
     ============================================================ */
  const MODES = [
    { id: "seq", name: "顺序练习", tone: "accent", icon: "list", desc: "按题号逐题作答，自动记住位置。" },
    { id: "random", name: "随机练习", tone: "accent", icon: "shuffle", desc: "打乱顺序，避免靠位置记答案。" },
    { id: "smart", name: "智能复习", tone: "ok", icon: "spark", desc: "先出答错的、没做过的和久未碰的，每轮 " + SMART_ROUND + " 题。" },
    { id: "wrong", name: "错题本", tone: "bad", icon: "xcircle", desc: "只练答错的题，连续答对 2 次移出。" },
    { id: "fav", name: "收藏夹", tone: "warn", icon: "star", desc: "练习标记过的题目。" },
    { id: "memo", name: "背题模式", tone: "plain", icon: "eye", desc: "直接显示答案，快速过一遍。" },
  ];
  const MODE_NAME = { redo: "错题重练", finals: "决赛模拟" };
  MODES.forEach((m) => { MODE_NAME[m.id] = m.name; });

  function calcStreak() {
    let n = 0; const d = new Date();
    if (!days[dayKey(d)]) d.setDate(d.getDate() - 1);      // 今天还没练，从昨天起算
    while (days[dayKey(d)]) { n++; d.setDate(d.getDate() - 1); }
    return n;
  }
  const statHtml = (x) => '<div class="stat ' + (x.cls || "") + '"><div class="v' + (x.raw ? " text" : "") + '">' +
    (x.raw ? esc(String(x.v)) : '<span data-count="' + x.v + '">' + x.v + "</span>") +
    (x.unit ? "<small>" + x.unit + "</small>" : "") + '</div><div class="k">' + x.k + "</div></div>";
  function countUp(root) {
    if (!motionOn()) return;
    $$("[data-count]", root).forEach((el) => {
      const to = +el.dataset.count || 0; if (!to) return;
      const t0 = performance.now(), dur = 600;
      const step = (now) => {
        const p = Math.min(1, (now - t0) / dur);
        el.textContent = Math.round(to * (1 - Math.pow(1 - p, 3)));
        if (p < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  }

  function pausedSession() {
    const s = store.get("session", null);
    return usable(s) && s.paused ? s : null;
  }

  function renderHome() {
    const st = C.bankStats(bank.questions, records);
    // 和主页一样，在页面上方写一行路径
    const segs = location.pathname.split("/").filter(Boolean);
    if (segs.length && /.html?$/i.test(segs[segs.length - 1])) segs.pop();
    $("#hero-kicker").innerHTML = '<span class="p">~/</span>' + esc(segs.pop() || "quiz") + (bank.kicker ? '<span class="sep">·</span>' + esc(bank.kicker) : "");
    $("#hero-title").textContent = bank.title;
    $("#hero-lead").textContent = bank.description || "共 " + bank.count + " 题。";

    const row = $("#bank-row"), sel = $("#bank-select");
    row.hidden = banksIndex.length < 2;
    if (!row.hidden) sel.innerHTML = banksIndex.map((b) => '<option value="' + esc(b.id) + '"' + (b.id === bank.id ? " selected" : "") + ">" + esc(b.short || b.title || b.id) + (b.count ? "（" + b.count + " 题）" : "") + "</option>").join("");

    const paused = pausedSession(), resume = $("#resume");
    resume.hidden = !paused;
    if (paused) {
      resume.innerHTML = '<div class="txt"><b>继续上次的练习</b>' + esc(paused.title) + " · 第 " + (paused.pos + 1) + " / " + paused.ids.length + " 题</div>" +
        '<button class="btn primary sm" type="button" data-act="resume">继续</button><button class="icon-btn small" type="button" data-act="resume-drop" aria-label="不再继续这一轮">×</button>';
    }

    $("#stats").innerHTML = [
      { k: "已练题数", v: st.seen, unit: "/" + st.total, cls: "accent" },
      { k: "正确率", v: st.accuracy, unit: "%", cls: st.answered ? (st.accuracy >= 80 ? "ok" : st.accuracy >= 60 ? "warn" : "bad") : "" },
      { k: "已掌握", v: st.mastered, unit: "题", cls: st.mastered ? "ok" : "" },
      { k: "错题本", v: st.wrongBook, unit: "题", cls: st.wrongBook ? "bad" : "" },
      { k: "连续天数", v: calcStreak(), unit: "天", cls: "" },
      { k: "今日作答", v: days[dayKey()] || 0, unit: "题", cls: "" },
    ].map(statHtml).join("");

    renderFinalsCard();
    renderModes();
    renderLessons();

    const foot = [];
    if (bank.disclaimer) foot.push(esc(bank.disclaimer));
    foot.push("进度只保存在这台设备的浏览器里，可在「设置」里导出，换设备后导入。打开过一次后，没有网络也能练。");
    if (bank.issues.length) foot.push("题库里有 " + bank.issues.length + " 道题格式无效，已跳过。");
    $("#foot").innerHTML = foot.join("<br>");
  }

  function renderFinalsCard() {
    const p = FINALS.pace.official;
    const last = (kind) => { for (let i = exams.length - 1; i >= 0; i--) if (exams[i].kind === kind) return exams[i]; return null; };
    const recent = [["must", "必答"], ["buzz", "抢答"], ["both", "两轮"]].map((k) => { const e = last(k[0]); return e ? k[1] + " " + e.score + " / " + e.max + " 分" : ""; }).filter(Boolean);
    $("#finals").innerHTML =
      "<div><h2>" + icon("flag") + "决赛模拟</h2><p class=\"sub\">按决赛知识问答的规则限时计分：必答每题 " + p.must + " 秒；抢答每题 " + p.buzz + " 秒，口答后自评，答错倒扣 10 分。</p></div>" +
      '<div class="rounds">' +
      '<button class="round" type="button" data-finals="must"><b>必答轮</b><span>单选与判断</span></button>' +
      '<button class="round" type="button" data-finals="buzz"><b>抢答轮</b><span>填空与简答</span></button>' +
      '<button class="round" type="button" data-finals="both"><b>两轮连赛</b><span>必答 + 抢答</span></button>' +
      "</div>" + (recent.length ? '<p class="last">最近成绩：' + recent.join(" · ") + "</p>" : "");
  }

  function renderModes() {
    const pool = scoped(), ids = pool.map((q) => q.id);
    const bar = $("#btn-scope");
    bar.classList.toggle("is-set", scopeIsSet());
    $("#scope-value").textContent = scopeText(scope);
    $("#scope-count").textContent = pool.length + " 题";
    const nWrong = pool.filter((q) => C.isWrong(records[q.id])).length;
    const nFav = pool.filter((q) => C.isFav(records[q.id])).length;
    const nDue = pool.filter((q) => C.levelOf(records[q.id]) < 2).length;
    const seqAt = ids.indexOf(progress.seq);
    $("#modes").innerHTML = MODES.map((m) => {
      let tag = "";
      if (m.id === "seq" && seqAt > 0 && seqAt < ids.length - 1) tag = '<span class="tag go">继续 ' + (seqAt + 1) + " / " + ids.length + "</span>";
      else if (m.id === "seq" || m.id === "random" || m.id === "memo") tag = '<span class="tag">' + pool.length + " 题</span>";
      else if (m.id === "wrong") tag = '<span class="tag' + (nWrong ? " hot" : "") + '">' + nWrong + " 题</span>";
      else if (m.id === "fav") tag = '<span class="tag">' + nFav + " 题</span>";
      else if (m.id === "smart" && nDue) tag = '<span class="tag">待巩固 ' + nDue + "</span>";
      return '<button class="mode tone-' + m.tone + '" type="button" data-mode="' + m.id + '"><span class="ic">' + icon(m.icon) + '</span><span class="t">' + m.name + '</span><span class="d">' + m.desc + "</span>" + tag + "</button>";
    }).join("");
  }

  function renderLessons() {
    const wrap = $("#lessons-wrap");
    wrap.hidden = !bank.lessons.length;
    if (wrap.hidden) return;
    $("#lessons").innerHTML = bank.lessons.map((l) => {
      const st = C.bankStats(bank.questions.filter((q) => q.lesson === l.key), records);
      const meter = [3, 2, 1, 0].map((lv) => (st.levels[lv] ? '<i class="lv' + lv + '" style="flex:' + st.levels[lv] + '"></i>' : "")).join("");
      return '<button class="lesson" type="button" data-lesson="' + esc(l.key) + '"><span class="no">' + esc(/^\d+$/.test(l.key) ? l.key : "·") + "</span>" +
        '<span><span class="name">' + esc(l.title || lessonShort(l.key)) + '</span><span class="meter" role="img" aria-label="已练 ' + st.seen + " 题，已掌握 " + st.mastered + " 题，共 " + st.total + ' 题">' + meter + "</span></span>" +
        '<span class="cnt">已练 ' + st.seen + " / " + st.total + "</span>" + icon("chevR") + "</button>";
    }).join("");
  }

  function goHome() {
    stopTimer(); cancelAutoNext(); closeSheet();
    session = null;
    renderHome();
    show("home");
    countUp($("#stats"));
  }

  /* ============================================================
     练习
     ============================================================ */
  const currentQ = () => (session ? qById.get(session.ids[session.pos]) : null);
  const saveSession = () => { if (session) store.set("session", session); };
  function endSession() { session = null; store.del("session"); }

  // 读回的会话是否还能用（题库没换、题目都在）
  function usable(s) {
    return !!s && typeof s === "object" && s.v === 1 && bank && s.bank === bank.id && Array.isArray(s.ids) && s.ids.length > 0 &&
      s.ids.every((id) => qById.has(id)) && Number.isInteger(s.pos) && s.pos >= 0 && s.pos < s.ids.length &&
      Date.now() - (s.startedAt || 0) < 7 * 864e5;
  }
  function hydrate(s) {
    ["resp", "draft", "result", "parts", "revealed", "manual", "undo", "order"].forEach((k) => { s[k] = plain(s[k]); });
    if (s.finals) { s.finals.round = plain(s.finals.round); s.finals.outcome = plain(s.finals.outcome); s.finals.limit = plain(s.finals.limit); }
    return s;
  }

  function buildIds(mode, pool) {
    switch (mode) {
      case "random": return C.shuffle(pool).map((q) => q.id);
      case "wrong": return pool.filter((q) => C.isWrong(records[q.id])).map((q) => q.id);
      case "fav": return pool.filter((q) => C.isFav(records[q.id])).map((q) => q.id);
      case "smart": return C.smartPick(pool, records, Math.min(SMART_ROUND, pool.length), Date.now());
      default: return pool.map((q) => q.id);
    }
  }
  function emptyMessage(mode) {
    const all = bank.questions, limited = scopeIsSet();
    if (mode === "wrong") {
      const n = all.filter((q) => C.isWrong(records[q.id])).length;
      return limited && n ? "当前范围里没有错题（全部范围有 " + n + " 题）" : "错题本是空的，先去练习吧";
    }
    if (mode === "fav") {
      const n = all.filter((q) => C.isFav(records[q.id])).length;
      return limited && n ? "当前范围里没有收藏（全部范围有 " + n + " 题）" : "还没有收藏任何题目";
    }
    return "当前范围里没有题目，请调整练习范围";
  }

  function startSession(mode, opts) {
    opts = opts || {};
    const ids = opts.ids || buildIds(mode, opts.pool || scoped());
    if (!ids.length) { toast(emptyMessage(mode)); return false; }
    stopTimer(); cancelAutoNext();
    session = {
      v: 1, bank: bank.id, mode, title: opts.title || MODE_NAME[mode] || "练习", ids, pos: 0,
      resp: {}, draft: {}, result: {}, parts: {}, revealed: {}, manual: {}, undo: {}, order: {},
      startedAt: Date.now(), paused: false, finals: opts.finals || null,
      custom: !!opts.ids && !opts.finals,        // 题目来自指定列表，而不是当前练习范围
    };
    if (opts.startId != null) session.pos = Math.max(0, ids.indexOf(opts.startId));
    else if (mode === "seq") { const at = ids.indexOf(progress.seq); if (at > 0 && at < ids.length - 1) session.pos = at; }
    saveSession();
    enterPractice();
    return true;
  }
  function enterPractice() {
    show("practice");
    renderQuestion(0);
    renderSheet();
    armTimer();
  }

  function startFinals(kind, count, pace) {
    const limit = FINALS.pace[pace] || FINALS.pace.official;
    const pool = scoped({ lessons: scope.lessons, types: [] });
    const rounds = kind === "both" ? ["must", "buzz"] : [kind];
    const ids = [], round = {};
    for (const r of rounds) {
      const picked = C.shuffle(C.roundPool(pool, r)).slice(0, count);
      if (!picked.length) { toast("当前范围里没有可用于" + FINALS[r].name + "的题目"); return false; }
      picked.forEach((q) => { ids.push(q.id); round[q.id] = r; });
    }
    return startSession("finals", { ids, title: kind === "both" ? "决赛模拟" : FINALS[kind].name, finals: { kind, round, limit: { must: limit.must, buzz: limit.buzz }, deadline: 0, deadlineFor: "", outcome: {} } });
  }
  const roundOf = (id) => (session && session.finals ? session.finals.round[id] : null);
  function finalsScore(s, onlyRound) {
    let n = 0;
    s.ids.forEach((id) => {
      const r = s.finals.round[id], out = s.finals.outcome[id];
      if (onlyRound && r !== onlyRound) return;
      if (out === "ok") n += FINALS[r].right; else if (out === "bad") n += FINALS[r].wrong;
    });
    return n;
  }

  function orderOf(q) {
    const base = q.options.map((_, i) => i);
    if (!base.length || !settings.shuffle || session.mode === "memo") return base;
    return session.order[q.id] || (session.order[q.id] = C.shuffle(base));
  }

  // 一道题在当前会话里的状态
  function viewOf(q) {
    const s = session, id = q.id;
    const memo = s.mode === "memo";
    const result = s.result[id];
    const done = result != null;
    const revealed = !!s.revealed[id] && !done;
    return { memo, result, done, revealed, show: memo || done || revealed, locked: memo || done || revealed, outcome: s.finals ? s.finals.outcome[id] : null };
  }

  /* ---------- 题目卡片 ---------- */

  // 题干里的空格按场合画成下划线、输入框、参考答案或作答结果
  function stemHtml(q, fill) {
    let i = 0;
    return esc(q.stem).replace(C.HOLE_G, () => {
      const k = i++;
      return (fill && fill(k)) || '<span class="blank-line" role="img" aria-label="空格"></span>';
    });
  }
  function blankInput(q, k, value) {
    const many = q.blanks.length > 1, label = many ? "第 " + (k + 1) + " 空" : "作答";
    return '<input class="blank-in" type="text" data-blank="' + k + '" value="' + esc(value || "") + '" aria-label="' + label + '" placeholder="' + label +
      '" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" maxlength="120" enterkeyhint="' + (k === q.blanks.length - 1 ? "done" : "next") + '">';
  }
  function fitBlank(el) {
    let w = 0;
    for (const ch of el.value) w += ch.charCodeAt(0) > 0xff ? 1 : 0.58;
    el.style.width = clamp(6.5, 24, w + 2) + "em";
  }
  const metaHtml = (q) => '<span class="qid">' + esc(C.questionLabel(q)) + '</span><span class="badge type-' + q.type + '">' + C.TYPE_LABEL[q.type] + "</span>" +
    (q.lesson ? '<span class="qlesson">' + esc(lessonShort(q.lesson)) + "</span>" : "");
  const favBtn = (q) => '<button class="mini' + (C.isFav(records[q.id]) ? " on" : "") + '" type="button" data-fav="' + esc(q.id) + '" aria-label="收藏" title="收藏">' + icon("star") + "</button>";

  function optionsHtml(q, picked, v, fresh) {
    const order = orderOf(q);
    return '<ul class="options" role="group" aria-label="选项">' + order.map((oi, vi) => {
      const on = picked.includes(oi);
      let cls = "opt", mark = "";
      if (v.show) {
        if (q.answers.includes(oi)) { cls += " is-correct" + (fresh && on ? " pop" : ""); mark = icon("check"); }
        else if (on) { cls += " is-wrong" + (fresh ? " shake" : ""); mark = icon("cross"); }
        else cls += " is-dim";
      } else if (on) cls += " is-picked";
      return '<li><button class="' + cls + '" type="button" data-oi="' + oi + '" data-vi="' + vi + '" aria-pressed="' + on + '"' + (v.locked ? " disabled" : "") +
        '><span class="key">' + C.LETTERS[vi] + '</span><span class="txt">' + esc(q.options[oi]) + '</span><span class="mark">' + mark + "</span></button></li>";
    }).join("") + "</ul>";
  }
  function tfHtml(q, picked, v, fresh) {
    return '<div class="tf" role="group" aria-label="判断">' + [true, false].map((val, vi) => {
      const on = picked === val;
      let cls = "opt", mark = "";
      if (v.show) {
        if (q.truth === val) { cls += " is-correct" + (fresh && on ? " pop" : ""); mark = icon("check"); }
        else if (on) { cls += " is-wrong" + (fresh ? " shake" : ""); mark = icon("cross"); }
        else cls += " is-dim";
      } else if (on) cls += " is-picked";
      return '<button class="' + cls + '" type="button" data-tf="' + val + '" data-vi="' + vi + '" aria-pressed="' + on + '"' + (v.locked ? " disabled" : "") +
        '><span class="key">' + C.LETTERS[vi] + '</span><span class="txt">' + (val ? "对" : "错") + '</span><span class="mark">' + mark + "</span></button>";
    }).join("") + "</div>";
  }
  function blankHtml(q, v) {
    const s = session, id = q.id, inline = q.holes === q.blanks.length;
    const typed = toList(s.resp[id]), parts = s.parts[id];
    const hasTyped = typed.some((t) => String(t || "").trim());
    let cell = null;
    if (!v.show) {
      if (!s.finals) { const draft = toList(s.draft[id]); cell = (k) => blankInput(q, k, draft[k]); }      // 抢答是口答，不放输入框
    } else if (v.done && !v.memo && hasTyped && parts) {
      cell = (k) => { const t = String(typed[k] || "").trim(); return t ? '<span class="blank-fill ' + (parts[k] ? "is-ok" : "is-bad") + '">' + esc(t) + "</span>" : '<span class="blank-fill is-none">未填</span>'; };
    } else cell = (k) => '<span class="blank-fill is-ans">' + esc(q.blanks[k][0]) + "</span>";
    if (inline || !cell) return '<p class="stem">' + stemHtml(q, cell) + "</p>";
    return '<p class="stem">' + stemHtml(q) + '</p><div class="blank-list">' + q.blanks.map((_, k) => "<label><span>第 " + (k + 1) + " 空</span>" + cell(k) + "</label>").join("") + "</div>";
  }
  function shortHtml(q, v) {
    const s = session, id = q.id;
    if (v.memo || s.finals) return "";
    if (!v.show) return '<textarea class="short-in" data-short rows="3" maxlength="2000" placeholder="可以先写下要点，或者直接口答，再看参考答案" aria-label="我的作答">' + esc(typeof s.draft[id] === "string" ? s.draft[id] : "") + "</textarea>";
    const mine = String((v.done ? s.resp[id] : s.draft[id]) || "").trim();
    return mine ? '<div class="mine"><b>我的作答</b>' + esc(mine) + "</div>" : "";
  }

  function answerLines(q) {
    if (q.type === "blank") {
      return q.blanks.map((g, k) => '<span class="fb-line"><span class="k">' + (q.blanks.length > 1 ? "第 " + (k + 1) + " 空" : "答案") + "</span>" + esc(g[0]) +
        (g.length > 1 ? '<span class="fb-alt">　也可以填：' + esc(g.slice(1).join(" / ")) + "</span>" : "") + "</span>").join("");
    }
    if (q.type === "short") return '<span class="fb-ref">' + esc(q.reference) + "</span>";
    return '<span class="fb-line"><span class="k">正确答案</span>' + esc(C.answerText(q, q.type === "tf" ? null : orderOf(q))) + "</span>";
  }
  function feedbackHtml(q, v, fresh) {
    if (!v.show) return "";
    const s = session, id = q.id, r = records[id];
    const note = q.note ? '<span class="fb-note"><span class="k">答题口径</span>' + esc(q.note) + "</span>" : "";
    const box = (tone, ic, inner) => '<div class="feedback ' + tone + (fresh ? " in" : "") + '"><span class="fb-ic">' + icon(ic) + "</span><div>" + inner + "</div></div>";
    if (v.memo) return box("", "eye", '<span class="fb-title">答案</span>' + answerLines(q) + note);
    if (v.revealed) return box("wait", "eye", '<span class="fb-title">参考答案 · 对照后自评</span>' + answerLines(q) + note);

    const ok = v.result === true, manual = !!s.manual[id];
    let title, tone = ok ? "ok" : "bad", points = "";
    if (s.finals) {
      const round = s.finals.round[id], rule = FINALS[round];
      title = { ok: "答对了", bad: "答错了", timeout: round === "must" ? "时间到，未提交" : "时间到，未作答", pass: "放弃本题" }[v.outcome] || "";
      if (v.outcome === "timeout" || v.outcome === "pass") tone = "wait";
      points = '<span class="fb-points">' + signed(v.outcome === "ok" ? rule.right : v.outcome === "bad" ? rule.wrong : 0) + " 分</span>";
    } else title = manual ? (ok ? "自评：答对了" : "自评：没答对") : ok ? "答对了" : "答错了";

    const lines = !ok || manual || q.type === "short" ? answerLines(q) : "";
    const settled = !s.finals || v.outcome === "ok" || v.outcome === "bad";
    const canFlip = (q.type === "blank" || q.type === "short") && (!ok || manual) && settled;
    const foot = '<span class="fb-foot">' + (r ? "<span>这道题累计 对 " + r.correct + " · 错 " + r.wrong + "</span>" : "") +
      (canFlip ? '<button class="link-btn" type="button" data-act="flip">' + (ok ? "改判为没答对" : "意思对、措辞不同？改判为答对") + "</button>" : "") + "</span>";
    return box(tone, ok ? "check" : "cross", '<span class="fb-title">' + title + points + "</span>" + lines + note + foot);
  }

  function cardHtml(q, fresh) {
    const s = session, id = q.id, v = viewOf(q), r = records[id];
    const hist = r && r.seen ? '<span class="hist">历史 <b class="ok">对 ' + r.correct + '</b> · <b class="bad">错 ' + r.wrong + "</b></span>" : "";
    const round = s.finals ? '<span class="badge in-round">' + FINALS[s.finals.round[id]].name.slice(0, 2) + "</span>" : "";
    const meta = '<div class="qmeta">' + round + '<span class="qid">' + esc(C.questionLabel(q)) + '</span><span class="badge type-' + q.type + '">' + C.TYPE_LABEL[q.type] + "</span>" +
      (q.lesson ? '<span class="qlesson">' + esc(lessonFull(q.lesson)) + "</span>" : "") +
      (C.isFav(r) ? '<span class="badge fav">★ 已收藏</span>' : "") + hist + "</div>";
    let body;
    if (q.type === "single" || q.type === "multi") {
      body = '<p class="stem">' + stemHtml(q) + "</p>" + optionsHtml(q, toList(v.done ? s.resp[id] : s.draft[id]), v, fresh) +
        (q.type === "multi" && !v.locked ? '<p class="hint" style="margin-top:10px">可选多项，选齐后提交；与答案完全一致才算对。</p>' : "");
    } else if (q.type === "tf") {
      body = '<p class="stem">' + stemHtml(q) + "</p>" + tfHtml(q, v.done ? s.resp[id] : s.draft[id], v, fresh);
    } else if (q.type === "blank") body = blankHtml(q, v);
    else body = '<p class="stem">' + stemHtml(q) + "</p>" + shortHtml(q, v);
    return meta + body + feedbackHtml(q, v, fresh);
  }

  function renderQuestion(dir) {
    const q = currentQ(), stage = $("#stage");
    const card = document.createElement("article");
    card.className = "qcard" + (dir > 0 ? " slide-next" : dir < 0 ? " slide-prev" : "");
    card.innerHTML = cardHtml(q, false);
    stage.replaceChildren(card);
    $$(".blank-in", card).forEach(fitBlank);
    updateChrome();
    // 电脑上直接把光标放进第一个空；手机上不自动弹出键盘
    const first = $(".blank-in", card);
    if (first && window.matchMedia("(hover: hover) and (pointer: fine)").matches) first.focus({ preventScroll: true });
  }
  // 同一道题的状态变了（判分、显示答案）：原地重画，不做换题动画
  function refreshCard(fresh) {
    const card = $("#stage .qcard");
    if (!card) { renderQuestion(0); return; }
    card.classList.remove("slide-next", "slide-prev");
    card.innerHTML = cardHtml(currentQ(), fresh);
    $$(".blank-in", card).forEach(fitBlank);
  }
  function paintPicked(q) {
    const picked = toList(session.draft[q.id]);
    $$("#stage .opt").forEach((b) => {
      const on = q.type === "tf" ? picked.includes(b.dataset.tf === "true") : picked.includes(+b.dataset.oi);
      b.classList.toggle("is-picked", on); b.setAttribute("aria-pressed", String(on));
    });
  }

  /* ---------- 顶部信息与底部按钮 ---------- */
  function actionState() {
    const s = session, q = currentQ(), id = q.id, v = viewOf(q);
    const last = s.pos === s.ids.length - 1;
    const nextBtn = { label: last ? (s.finals ? "查看成绩" : s.mode === "memo" ? "结束" : "完成") : "下一题", act: "next", tone: "primary", icon: last ? "check" : "chevR" };
    if (v.memo || v.done) return { main: nextBtn };
    const drafted = C.hasResponse(q, s.draft[id]);
    if (s.finals) {
      if (s.finals.round[id] === "must") return { main: { label: "确认提交", act: "commit", tone: "accent", disabled: !drafted } };
      if (v.revealed) return { alt: { label: "答错 −10", act: "judge-bad", tone: "bad" }, main: { label: "答对 +10", act: "judge-ok", tone: "ok" } };
      return { alt: { label: "放弃", act: "pass", tone: "" }, main: { label: "口答完毕 · 看答案", act: "reveal", tone: "accent" } };
    }
    if (v.revealed) return { alt: { label: "没答对", act: "judge-bad", tone: "bad" }, main: { label: "答对了", act: "judge-ok", tone: "ok" } };
    if (q.type === "multi") return { main: { label: "提交答案", act: "commit", tone: "accent", disabled: !drafted } };
    if (q.type === "blank") return { alt: { label: "看答案", act: "reveal", tone: "" }, main: { label: "提交", act: "commit", tone: "accent" } };
    if (q.type === "short") return { main: { label: "看参考答案", act: "reveal", tone: "accent" } };
    return { main: Object.assign({}, nextBtn, { label: last ? "完成" : "跳过", tone: "" }) };
  }
  function setBtn(el, spec, grow) {
    el.hidden = !spec;
    if (!spec) return;
    el.disabled = !!spec.disabled; el.dataset.act = spec.act;
    el.className = "btn " + (spec.tone || "") + (grow ? " grow" : "");
    el.innerHTML = esc(spec.label) + (spec.icon ? icon(spec.icon) : "");
  }
  function renderActions() {
    const a = actionState();
    setBtn($("#btn-alt"), a.alt, false);
    setBtn($("#btn-main"), a.main, true);
  }
  function updateChrome() {
    const s = session, n = s.ids.length, i = s.pos, q = currentQ();
    let name = s.title, counter = i + 1 + " / " + n;
    if (s.finals && s.finals.kind === "both") {
      const r = s.finals.round[q.id], inRound = s.ids.filter((id) => s.finals.round[id] === r);
      name = FINALS[r].name; counter = inRound.indexOf(q.id) + 1 + " / " + inRound.length;
    }
    $("#p-mode").textContent = name;
    $("#p-counter").textContent = counter;
    $("#p-bar").style.transform = "scaleX(" + (i + 1) / n + ")";
    const score = $("#p-score");
    score.hidden = !s.finals;
    if (s.finals) score.textContent = "得分 " + String(finalsScore(s)).replace("-", "−");
    $("#btn-prev").disabled = i === 0;
    const fav = C.isFav(records[q.id]), fb = $("#btn-fav");
    fb.classList.toggle("is-fav", fav); fb.setAttribute("aria-pressed", String(fav));
    const answered = s.ids.filter((id) => s.result[id] != null).length;
    $("#sheet-count").textContent = s.mode === "memo" ? "第 " + (i + 1) + " / " + n + " 题" : "已答 " + answered + " / " + n;
    const fin = $("#btn-finish");
    fin.textContent = s.finals ? "退出模拟" : s.mode === "memo" ? "结束背题" : "结束本轮";
    renderActions();
  }

  /* ---------- 作答 ---------- */
  function syncDraft() {
    if (!session || current !== "practice") return;
    const q = currentQ(), card = $("#stage .qcard");
    if (!q || !card || viewOf(q).locked) return;
    if (q.type === "blank") { const ins = $$(".blank-in", card); if (ins.length) session.draft[q.id] = ins.map((el) => el.value); }
    else if (q.type === "short") { const ta = $("[data-short]", card); if (ta) session.draft[q.id] = ta.value; }
  }

  // 首次判定时记入作答记录；改判时先还原到判定前的记录再重记，避免同一题重复计数
  function setResult(q, ok) {
    const s = session, id = q.id, cur = rec(id);
    if (s.undo[id]) records[id] = Object.assign({}, s.undo[id], { fav: cur.fav });
    else { s.undo[id] = Object.assign({}, cur); const k = dayKey(); days[k] = (days[k] || 0) + 1; saveDays(); }
    const change = C.applyAnswer(rec(id), ok, Date.now());
    s.result[id] = ok;
    saveRecords();
    return change;
  }
  function afterResult(q, ok, change) {
    const s = session;
    refreshCard(true); updateChrome(); updateCell(s.pos); saveSession();
    announce((ok ? "答对了。" : "答错了。") + (ok && q.type !== "short" ? "" : "正确答案：" + C.answerText(q, q.options.length ? orderOf(q) : null)));
    if (change === "mastered") toast("连续答对 2 次，已移出错题本");
    const last = s.pos >= s.ids.length - 1;
    if (!s.finals && settings.autoNext !== "off" && !last && (ok || s.manual[q.id])) scheduleNext(settings.autoNext === "fast" ? 900 : 1800);
  }

  function onPick(btn) {
    const s = session, q = currentQ();
    if (!s || !q || viewOf(q).locked) return;
    cancelAutoNext();
    const id = q.id, value = q.type === "tf" ? btn.dataset.tf === "true" : +btn.dataset.oi;
    if (q.type === "multi") {
      const d = toList(s.draft[id]), at = d.indexOf(value);
      if (at < 0) d.push(value); else d.splice(at, 1);
      s.draft[id] = d;
    } else s.draft[id] = value;
    if (q.type === "multi" || s.finals) {          // 多选和必答轮都要再按一次提交
      paintPicked(q); renderActions(); saveSession(); btn.blur();
      return;
    }
    commitCurrent();
  }
  function commitCurrent() {
    const s = session, q = currentQ();
    if (!s || !q || viewOf(q).locked) return;
    cancelAutoNext(); syncDraft();
    const id = q.id, draft = s.draft[id];
    if (!C.hasResponse(q, draft)) { toast(q.type === "blank" ? "先填写答案；想不起来可以点「看答案」" : "请先选择答案"); return; }
    const g = C.grade(q, draft);
    s.resp[id] = draft; delete s.draft[id];
    if (g.parts) s.parts[id] = g.parts;
    if (s.finals) { settleFinals(g.ok ? "ok" : "bad"); return; }
    afterResult(q, g.ok, setResult(q, g.ok));
  }
  function revealCurrent() {
    const s = session, q = currentQ();
    if (!s || !q || viewOf(q).locked) return;
    cancelAutoNext(); syncDraft();
    s.revealed[q.id] = true;
    if (s.finals) { stopTimer(); s.finals.deadline = 0; paintTimer(null); }
    saveSession();
    refreshCard(true); renderActions(); updateCell(s.pos);
    announce("参考答案：" + C.answerText(q) + "。请自评。");
  }
  function judgeCurrent(ok) {
    const s = session, q = currentQ();
    if (!s || !q) return;
    const id = q.id;
    if (!s.revealed[id] || s.result[id] != null) return;
    s.manual[id] = true;
    if (s.draft[id] != null) { s.resp[id] = s.draft[id]; delete s.draft[id]; }
    if (s.finals) { settleFinals(ok ? "ok" : "bad"); return; }
    afterResult(q, ok, setResult(q, ok));
  }
  function flipCurrent() {
    const s = session, q = currentQ();
    if (!s || !q || s.result[q.id] == null) return;
    cancelAutoNext();
    const ok = !s.result[q.id];
    s.manual[q.id] = true;
    if (s.finals) s.finals.outcome[q.id] = ok ? "ok" : "bad";
    const change = setResult(q, ok);
    refreshCard(false); updateChrome(); updateCell(s.pos); saveSession();
    if (change === "mastered") toast("连续答对 2 次，已移出错题本"); else toast(ok ? "已改判为答对" : "已改判为没答对");
  }

  /* ---------- 决赛模拟：逐题计时与结算 ---------- */
  let timerId = 0;
  function stopTimer() { if (timerId) { clearInterval(timerId); timerId = 0; } }
  function paintTimer(left, limit) {
    const el = $("#p-timer"), bar = $("#timebar");
    if (left == null) { el.hidden = true; bar.hidden = true; el.classList.remove("low"); return; }
    const sec = Math.ceil(left / 1000), low = sec <= 5;
    el.hidden = false; bar.hidden = false;
    el.textContent = sec + " 秒"; el.classList.toggle("low", low); bar.classList.toggle("low", low);
    $("#timebar-fill").style.transform = "scaleX(" + clamp(0, 1, left / (limit * 1000)) + ")";
  }
  function armTimer() {
    stopTimer();
    const s = session, f = s && s.finals;
    if (!f) { paintTimer(null); return; }
    const q = currentQ(), id = q.id, limit = f.limit[f.round[id]];
    if (!limit || f.outcome[id] || s.revealed[id]) { paintTimer(null); return; }
    if (f.deadlineFor !== id || !f.deadline) { f.deadline = Date.now() + limit * 1000; f.deadlineFor = id; saveSession(); }
    const tick = () => {
      if (session !== s || currentQ() !== q) { stopTimer(); return; }
      const left = f.deadline - Date.now();
      if (left <= 0) { paintTimer(0, limit); settleFinals("timeout"); return; }
      paintTimer(left, limit);
    };
    tick();
    if (!f.outcome[id]) timerId = setInterval(tick, 200);
  }
  // 结算当前题。超时与放弃不得分；在练习记录里按没答对算，之后会出现在错题本里。
  function settleFinals(outcome) {
    const s = session, q = currentQ(), id = q.id, f = s.finals;
    stopTimer(); cancelAutoNext();
    if (outcome === "timeout" || outcome === "pass") { delete s.draft[id]; delete s.resp[id]; }
    f.outcome[id] = outcome; f.deadline = 0;
    setResult(q, outcome === "ok");
    paintTimer(null);
    refreshCard(true); updateChrome(); updateCell(s.pos); saveSession();
    const sc = $("#p-score"); sc.classList.remove("bump"); void sc.offsetWidth; sc.classList.add("bump");
    const rule = FINALS[f.round[id]], pts = outcome === "ok" ? rule.right : outcome === "bad" ? rule.wrong : 0;
    announce(({ ok: "答对了", bad: "答错了", timeout: "时间到", pass: "已放弃" })[outcome] + "，" + signed(pts) + " 分。正确答案：" + C.answerText(q, q.options.length ? orderOf(q) : null));
  }

  /* ---------- 换题 ---------- */
  let autoTimer = 0;
  function scheduleNext(ms) {
    cancelAutoNext();
    const owner = session, pos = owner.pos;
    autoTimer = setTimeout(() => { autoTimer = 0; if (session === owner && owner.pos === pos && current === "practice" && !modalOpen && !sheetOpen) next(); }, ms);
  }
  function cancelAutoNext() { if (autoTimer) { clearTimeout(autoTimer); autoTimer = 0; } }
  function goTo(pos, dir) {
    const s = session; if (!s) return;
    pos = clamp(0, s.ids.length - 1, pos);
    if (pos === s.pos) return;
    // 决赛模拟只能在当前题结算后前进到下一题
    if (s.finals && !(pos === s.pos + 1 && s.finals.outcome[currentQ().id])) return;
    cancelAutoNext(); syncDraft();
    const before = roundOf(currentQ().id);
    dir = dir || (pos > s.pos ? 1 : -1);
    s.pos = pos;
    if (s.mode === "seq") { progress.seq = currentQ().id; saveProgress(); }
    saveSession();
    renderQuestion(dir); updateCells(); armTimer();
    closeSheet();
    if (window.scrollY > 40) window.scrollTo(0, 0);
    const after = roundOf(currentQ().id);
    if (after && before && after !== before) toast("进入" + FINALS[after].name + "：答对 +10，答错 −10，放弃不扣分", 3200);
  }
  function next() {
    const s = session; if (!s) return;
    if (s.pos >= s.ids.length - 1) {
      if (s.finals && !s.finals.outcome[currentQ().id]) return;
      finish(); return;
    }
    goTo(s.pos + 1, 1);
  }
  function prev() { if (session && !session.finals) goTo(session.pos - 1, -1); }

  function doAction(act) {
    if (!session || current !== "practice") return;
    if (act === "next") next();
    else if (act === "commit") commitCurrent();
    else if (act === "reveal") revealCurrent();
    else if (act === "judge-ok") judgeCurrent(true);
    else if (act === "judge-bad") judgeCurrent(false);
    else if (act === "pass") settleFinals("pass");
    else if (act === "flip") flipCurrent();
  }

  /* ---------- 结束一轮 ---------- */
  function finish() {
    const s = session; if (!s) return;
    if (s.finals) { finishFinals(); return; }
    cancelAutoNext(); syncDraft();
    const ids = s.ids, lastId = ids[ids.length - 1];
    if (s.mode === "seq") {
      if (s.pos >= ids.length - 1 && s.result[lastId] != null) delete progress.seq; else progress.seq = currentQ().id;
      saveProgress();
    }
    const answered = ids.filter((id) => s.result[id] != null);
    if (s.mode === "memo" || !answered.length) { endSession(); goHome(); return; }
    const correct = answered.filter((id) => s.result[id]).length;
    const wrong = answered.filter((id) => !s.result[id]).map((id) => ({ q: qById.get(id), resp: s.resp[id], order: s.order[id] }));
    const pct = Math.round((correct / answered.length) * 100);
    endSession();
    showResult({
      title: s.title + " · 本轮小结", unit: "%", ring: pct, ringMax: 100, celebrate: answered.length >= 10 && pct === 100,
      nums: [
        { k: "作答", v: answered.length, unit: "/" + ids.length, cls: "accent" },
        { k: "答对", v: correct, cls: "ok" },
        { k: "答错", v: wrong.length, cls: wrong.length ? "bad" : "" },
        { k: "正确率", v: pct, unit: "%", cls: "" },
      ],
      wrong, reviewTitle: "错题回顾", allGood: "这一轮作答的题目全部答对",
      actions: [
        { label: "再练一轮", cls: "primary", fn: () => (s.custom ? startSession(s.mode, { ids: s.ids, title: s.title }) : startSession(s.mode)) },
        wrong.length ? { label: "只练本轮错题", cls: "accent", fn: () => startSession("redo", { ids: wrong.map((w) => w.q.id) }) } : null,
        { label: "回首页", cls: "", fn: goHome },
      ].filter(Boolean),
    });
  }
  function finishFinals() {
    const s = session, f = s.finals;
    if (s.ids.some((id) => !f.outcome[id])) return;
    stopTimer();
    const count = (out) => s.ids.filter((id) => f.outcome[id] === out).length;
    const ok = count("ok"), bad = count("bad"), idle = count("timeout") + count("pass");
    const total = s.ids.length, max = total * 10, score = finalsScore(s);
    const dur = Math.round((Date.now() - s.startedAt) / 1000);
    exams.push({ t: Date.now(), kind: f.kind, score, max, correct: ok, wrong: bad, idle, total, dur });
    if (exams.length > 30) exams = exams.slice(-30);
    saveExams();
    const wrong = s.ids.filter((id) => f.outcome[id] !== "ok").map((id) => ({ q: qById.get(id), resp: s.resp[id], order: s.order[id], outcome: f.outcome[id] }));
    const note = f.kind === "both" ? "必答轮 " + finalsScore(s, "must") + " 分，抢答轮 " + finalsScore(s, "buzz") + " 分。"
      : f.kind === "buzz" ? "抢答答错每题倒扣 10 分，没有把握时放弃不扣分。" : "必答答错或超时不扣分，每题都要确认提交。";
    const again = { kind: f.kind, count: f.kind === "both" ? total / 2 : total, limit: f.limit };
    endSession();
    showResult({
      title: "决赛模拟 · " + (f.kind === "both" ? "两轮总分" : FINALS[f.kind].name), unit: "分", ring: score, ringMax: max, celebrate: score >= max * 0.9,
      nums: [
        { k: "答对", v: ok, unit: "/" + total, cls: "ok" },
        { k: "答错", v: bad, cls: bad ? "bad" : "" },
        { k: "超时或放弃", v: idle, cls: "" },
        { k: "用时", v: fmtDur(dur), raw: true, cls: "" },
      ],
      note, wrong, reviewTitle: "没有得分的题", allGood: "全部答对",
      actions: [
        { label: "再来一轮", cls: "primary", fn: () => { const pace = Object.keys(FINALS.pace).find((p) => FINALS.pace[p].must === again.limit.must && FINALS.pace[p].buzz === again.limit.buzz) || "official"; startFinals(again.kind, again.count, pace); } },
        wrong.length ? { label: "重练这些题", cls: "accent", fn: () => startSession("redo", { ids: wrong.map((w) => w.q.id) }) } : null,
        { label: "回首页", cls: "", fn: goHome },
      ].filter(Boolean),
    });
  }

  async function exitPractice() {
    const s = session;
    if (!s) { goHome(); return; }
    if (s.finals) {
      if (s.ids.every((id) => s.finals.outcome[id])) { finishFinals(); return; }
      const ok = await ask("退出决赛模拟？", "这一轮的成绩不会保存；已经作答的题目仍会记入练习记录。", "退出", "继续作答");
      if (!ok || session !== s) return;
      endSession(); goHome(); return;
    }
    cancelAutoNext(); syncDraft();
    if (s.mode === "seq") { progress.seq = currentQ().id; saveProgress(); }
    const touched = s.pos > 0 || Object.keys(s.result).length > 0 || Object.keys(s.revealed).length > 0;
    if (touched) { s.paused = true; store.set("session", s); } else store.del("session");
    goHome();
  }
  function resumeSession() {
    const s = pausedSession();
    if (!s) { renderHome(); return; }
    session = hydrate(s); session.paused = false; saveSession();
    enterPractice();
  }

  /* ============================================================
     结果页
     ============================================================ */
  let resultActions = [];
  function showResult(r) {
    $("#r-title").textContent = r.title;
    $("#result-nums").innerHTML = r.nums.map(statHtml).join("");
    const note = $("#result-note"); note.hidden = !r.note; note.textContent = r.note || "";
    resultActions = r.actions;
    $("#result-actions").innerHTML = r.actions.map((a, i) => '<button class="btn ' + (a.cls || "") + '" type="button" data-i="' + i + '">' + esc(a.label) + "</button>").join("");
    $("#review-title").innerHTML = r.wrong.length ? esc(r.reviewTitle) + '<span class="count">' + r.wrong.length + " 题</span>" : esc(r.allGood);
    $("#review-list").innerHTML = r.wrong.map(reviewHtml).join("");
    const ratio = clamp(0, 1, r.ring / r.ringMax), ring = $("#ring"), barEl = $("#ring-bar");
    ring.classList.toggle("good", ratio >= 0.8); ring.classList.toggle("poor", ratio < 0.6);
    $("#ring-unit").textContent = r.unit;
    const num = $("#ring-num"); num.dataset.count = r.ring; num.textContent = r.ring;
    barEl.style.transition = "none"; barEl.style.strokeDashoffset = "351.86";
    show("result");
    void barEl.getBoundingClientRect();
    barEl.style.transition = "";
    barEl.style.strokeDashoffset = String(351.86 * (1 - Math.max(ratio, r.ring > 0 ? 0.01 : 0)));
    countUp(screens.result);
    if (r.celebrate) confetti();
  }
  function reviewHtml(w) {
    const q = w.q;
    let mine;
    if (w.outcome === "timeout") mine = '<span class="muted">超时，未作答</span>';
    else if (w.outcome === "pass") mine = '<span class="muted">放弃</span>';
    else {
      const t = C.responseText(q, w.resp, w.order);
      mine = t ? '<span class="bad">' + esc(t) + "</span>" : '<span class="muted">' + (q.type === "blank" || q.type === "short" ? "口答，自评没答对" : "未作答") + "</span>";
    }
    const right = q.type === "short" ? '<span class="ref">' + esc(q.reference) + "</span>" : '<span class="ok">' + esc(C.answerText(q, w.order)) + "</span>";
    return '<li class="review"><div class="row">' + metaHtml(q) + '<span class="tools">' + favBtn(q) + "</span></div>" +
      '<p class="stem">' + stemHtml(q) + '</p><div class="ans"><div><span class="k">你的作答</span>' + mine + "</div>" +
      '<div><span class="k">' + (q.type === "short" ? "参考答案" : "正确答案") + "</span>" + right + "</div>" +
      (q.note ? '<div class="note"><span class="k">答题口径</span>' + esc(q.note) + "</div>" : "") + "</div></li>";
  }
  function confetti() {
    if (!motionOn() || !document.body.animate) return;
    const colors = ["#e0921d", "#2a7a4b", "#2c5282", "#b8372d"];
    const cx = window.innerWidth / 2, cy = Math.min(window.innerHeight * 0.32, 260);
    for (let i = 0; i < 36; i++) {
      const d = document.createElement("i");
      d.className = "confetti"; d.style.background = colors[i % 4];
      document.body.appendChild(d);
      const dx = (Math.random() - 0.5) * 440, dy = 60 - Math.random() * 320, rot = (Math.random() - 0.5) * 720;
      const a = d.animate([
        { transform: "translate(" + cx + "px," + cy + "px) scale(0.6)", opacity: 1 },
        { transform: "translate(" + (cx + dx) + "px," + (cy + dy) + "px) rotate(" + rot + "deg) scale(1.1)", opacity: 0 },
      ], { duration: 1200 + Math.random() * 500, easing: "cubic-bezier(0.1, 0.7, 0.2, 1)", fill: "forwards" });
      a.onfinish = a.oncancel = () => d.remove();
    }
  }

  /* ============================================================
     答题卡
     ============================================================ */
  const sheet = $("#sheet"), scrim = $("#scrim");
  const drawerMq = window.matchMedia("(max-width: 1023px)");
  let sheetOpen = false;
  function paintSheet() { sheet.classList.toggle("open", sheetOpen); scrim.classList.toggle("show", sheetOpen); }
  function openSheet() {
    if (!drawerMq.matches || sheetOpen || !session) return;
    sheetOpen = true; paintSheet();
    const cur = $("#sheet-grid .cur");
    if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: "center" });
  }
  function closeSheet() { if (!sheetOpen) return; sheetOpen = false; paintSheet(); }
  if (drawerMq.addEventListener) drawerMq.addEventListener("change", () => { sheetOpen = false; paintSheet(); });

  function cellClass(i) {
    const s = session, id = s.ids[i];
    let c = "cell";
    if (i === s.pos) c += " cur";
    const out = s.finals && s.finals.outcome[id];
    if (out === "timeout" || out === "pass") c += " skip";
    else if (s.result[id] === true) c += " ok";
    else if (s.result[id] === false) c += " bad";
    else if (s.revealed[id]) c += " wait";
    if (C.isFav(records[id])) c += " fav";
    return c;
  }
  function renderSheet() {
    const locked = session.finals ? " disabled" : "";
    $("#sheet-grid").innerHTML = session.ids.map((id, i) => '<button class="cell" type="button" data-i="' + i + '" aria-label="第 ' + (i + 1) + " 题，" + esc(C.questionLabel(qById.get(id))) + '"' + locked + ">" + (i + 1) + "</button>").join("");
    updateCells();
  }
  function updateCell(i) { if (!session) return; const el = $("#sheet-grid").children[i]; if (el) el.className = cellClass(i); }
  function updateCells() { if (!session) return; const cells = $("#sheet-grid").children; for (let i = 0; i < cells.length; i++) cells[i].className = cellClass(i); }

  /* ---------- 收藏 ---------- */
  function toggleFav(id, btn) {
    const r = rec(id);
    r.fav = !r.fav; saveRecords();
    if (btn) { btn.classList.remove("star"); void btn.offsetWidth; btn.classList.add("star"); }
    toast(r.fav ? "已加入收藏" : "已取消收藏");
    return r.fav;
  }

  /* ============================================================
     浏览与搜索
     ============================================================ */
  const browse = { q: "", status: "all", types: [], lesson: "", visible: [] };
  let searchCache = new Map();
  function haystack(q) {
    let h = searchCache.get(q.id);
    if (h == null) {
      h = [q.id, q.stem, q.options.join("\n"), C.answerText(q), q.blanks.map((g) => g.join("\n")).join("\n"), q.reference, q.note, q.lesson ? lessonFull(q.lesson) : "", C.TYPE_LABEL[q.type]].join("\n").toLowerCase();
      searchCache.set(q.id, h);
    }
    return h;
  }
  function browseMatch(q) {
    const r = records[q.id];
    if (browse.status === "wrong" && !C.isWrong(r)) return false;
    if (browse.status === "fav" && !C.isFav(r)) return false;
    if (browse.status === "new" && !C.isNew(r)) return false;
    if (browse.lesson && q.lesson !== browse.lesson) return false;
    if (browse.types.length && !browse.types.includes(q.type)) return false;
    return !browse.q || browse.q.toLowerCase().split(/\s+/).every((w) => haystack(q).includes(w));
  }
  function itemHtml(q) {
    const r = records[q.id];
    const st = r && r.seen ? '<span class="ok">对 ' + r.correct + '</span> · <span class="bad">错 ' + r.wrong + "</span>" : "未做";
    let body;
    if (q.options.length) body = '<ul class="opt-lines">' + q.options.map((o, i) => '<li class="' + (q.answers.includes(i) ? "is-ans" : "") + '">' + C.LETTERS[i] + ". " + esc(o) + "</li>").join("") + "</ul>";
    else if (q.type === "tf") body = '<div class="ans ans-only"><div><span class="k">答案</span><span class="ok">' + (q.truth ? "对" : "错") + "</span></div></div>";
    else if (q.type === "blank") body = '<div class="ans ans-only">' + q.blanks.map((g, k) => '<div><span class="k">' + (q.blanks.length > 1 ? "第 " + (k + 1) + " 空" : "答案") + '</span><span class="ok">' + esc(g[0]) + "</span>" +
      (g.length > 1 ? '<span class="muted">　也可以填：' + esc(g.slice(1).join(" / ")) + "</span>" : "") + "</div>").join("") + "</div>";
    else body = '<div class="ans ans-only"><div><span class="k">参考答案</span><span class="ref">' + esc(q.reference) + "</span></div></div>";
    const note = q.note ? '<div class="ans ans-only"><div class="note"><span class="k">答题口径</span>' + esc(q.note) + "</div></div>" : "";
    return '<li class="item"><div class="row">' + metaHtml(q) + '<span class="st">' + st + '</span><span class="tools">' + favBtn(q) +
      '<button class="mini" type="button" data-go="' + esc(q.id) + '" aria-label="从这题开始练习" title="从这题开始练习">' + icon("play") + "</button></span></div>" +
      '<p class="stem">' + stemHtml(q) + "</p>" + body + note + "</li>";
  }
  function applyBrowse() {
    const list = bank.questions.filter(browseMatch);
    browse.visible = list.map((q) => q.id);
    const ul = $("#browse-list");
    ul.dataset.answers = settings.browseAnswers ? "1" : "0";
    ul.innerHTML = list.map(itemHtml).join("");
    $("#browse-count").textContent = list.length + " / " + bank.questions.length + " 题";
    $("#browse-empty").hidden = list.length > 0;
  }
  function renderBrowse() {
    $("#search").value = browse.q;
    $$("#browse-status button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.v === browse.status)));
    $("#toggle-answers").setAttribute("aria-pressed", String(settings.browseAnswers));
    const ls = $("#browse-lesson");
    ls.hidden = !bank.lessons.length;
    if (!bank.lessons.some((l) => l.key === browse.lesson)) browse.lesson = "";
    ls.innerHTML = '<option value="">全部课次</option>' + bank.lessons.map((l) => '<option value="' + esc(l.key) + '"' + (l.key === browse.lesson ? " selected" : "") + ">" + esc(lessonFull(l.key)) + "</option>").join("");
    browse.types = browse.types.filter((t) => bank.types.includes(t));
    $("#browse-types").innerHTML = bank.types.map((t) => '<button class="chip" type="button" data-type="' + t + '" aria-pressed="' + browse.types.includes(t) + '">' + C.TYPE_LABEL[t] +
      " <small>" + bank.questions.filter((q) => q.type === t).length + "</small></button>").join("");
    applyBrowse();
  }
  function openBrowse() { renderBrowse(); show("browse"); }

  /* ============================================================
     各个对话框
     ============================================================ */
  function openScope() {
    const total = (sc) => scoped(sc).length;
    const lessonsHtml = bank.lessons.length ? "<h3>课次</h3><div class=\"picks\">" + bank.lessons.map((l) => '<button class="pick" type="button" data-lesson="' + esc(l.key) + '" aria-pressed="' + scope.lessons.includes(l.key) + '"><span class="no">' +
      esc(/^\d+$/.test(l.key) ? l.key : "·") + "</span><b>" + esc(l.title || lessonShort(l.key)) + "</b><small>" + l.count + " 题</small></button>").join("") + "</div>" : "";
    const typesHtml = "<h3>题型</h3><div class=\"chips\">" + bank.types.map((t) => '<button class="chip" type="button" data-type="' + t + '" aria-pressed="' + scope.types.includes(t) + '">' + C.TYPE_LABEL[t] +
      " <small>" + bank.questions.filter((q) => q.type === t).length + "</small></button>").join("") + "</div>";
    openModal("<h2>练习范围 " + closeBtn + "</h2><p>选要练的课次和题型，不选表示全部。范围对下面六种练习模式生效；决赛模拟只按课次取题。</p>" + lessonsHtml + typesHtml +
      '<div class="btn-row"><button class="btn" type="button" data-act="all">恢复全部</button><button class="btn primary" type="button" data-close="1" id="scope-done"></button></div>',
      (e) => {
        const pick = e.target.closest("[data-lesson], [data-type]");
        if (pick) {
          const list = pick.dataset.lesson != null ? scope.lessons : scope.types, v = pick.dataset.lesson != null ? pick.dataset.lesson : pick.dataset.type;
          const at = list.indexOf(v);
          if (at < 0) list.push(v); else list.splice(at, 1);
          pick.setAttribute("aria-pressed", String(at < 0));
        } else if (e.target.closest('[data-act="all"]')) {
          scope.lessons = []; scope.types = [];
          $$("[data-lesson], [data-type]", modalBox).forEach((b) => b.setAttribute("aria-pressed", "false"));
        } else return;
        $("#scope-done").textContent = "完成 · " + total(scope) + " 题";
      },
      () => { scope = cleanScope(scope); saveScope(); if (current === "home") renderHome(); });
    $("#scope-done").textContent = "完成 · " + total(scope) + " 题";
  }

  function openFinals(kind) {
    const pick = { kind: kind || "must" };
    const pool = scoped({ lessons: scope.lessons, types: [] });
    const nMust = C.roundPool(pool, "must").length, nBuzz = C.roundPool(pool, "buzz").length;
    const o = FINALS.pace.official, h = FINALS.pace.hard;
    const recent = exams.slice(-5).reverse().map((e) => fmtDate(e.t) + " " + ({ must: "必答", buzz: "抢答", both: "两轮" }[e.kind] || "") + " " + e.score + " / " + e.max).join("　");
    openModal("<h2>决赛模拟 " + closeBtn + "</h2>" +
      '<ul class="rules">' +
      "<li><b>必答轮</b>：抽单选与判断。每题 " + o.must + " 秒，选好后要按「确认提交」；答对 +10，答错或超时不扣分。</li>" +
      "<li><b>抢答轮</b>：抽填空与简答。每题 " + o.buzz + " 秒，先说结论再补一句理由，说完看答案自评；答对 +10，答错 −10，放弃不扣分。</li>" +
      "</ul>" +
      '<div class="field"><span class="lbl">轮次</span>' + seg("kind", pick.kind, [{ v: "must", l: "必答" }, { v: "buzz", l: "抢答" }, { v: "both", l: "两轮连赛" }]) + "</div>" +
      '<div class="field"><span class="lbl">每轮题数</span>' + seg("finalsCount", settings.finalsCount, [{ v: 5, l: "5" }, { v: 10, l: "10" }, { v: 20, l: "20" }]) + "</div>" +
      '<div class="field"><span class="lbl">限时<span class="tip">加压：必答 ' + h.must + " 秒，抢答 " + h.buzz + " 秒</span></span>" + seg("finalsPace", settings.finalsPace, [{ v: "official", l: "正式" }, { v: "hard", l: "加压" }, { v: "off", l: "不限时" }]) + "</div>" +
      "<p>取题范围：" + esc(bank.lessons.length ? (scope.lessons.length ? scopeText({ lessons: scope.lessons, types: [] }).split(" · ")[0] : "全部课次") : "全部题目") + "，必答可抽 " + nMust + " 题，抢答可抽 " + nBuzz + " 题。现场以最新公告和主持人指示为准。</p>" +
      (recent ? "<h3>最近成绩</h3><p>" + esc(recent) + "</p>" : "") +
      '<div class="btn-row"><button class="btn" type="button" data-close="0">取消</button><button class="btn accent" type="button" data-act="start" data-autofocus>开始</button></div>',
      (e) => {
        const sv = segValue(e);
        if (sv) { if (sv.key === "kind") pick.kind = sv.value; else { settings[sv.key] = sv.value; saveSettings(); } return; }
        if (e.target.closest('[data-act="start"]')) { closeModal(false); startFinals(pick.kind, settings.finalsCount, settings.finalsPace); }
      });
  }

  function download(name, text) {
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" })), a = document.createElement("a");
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }
  function pickFile(cb) {
    const inp = document.createElement("input");
    inp.type = "file"; inp.accept = "application/json,.json";
    inp.addEventListener("change", () => {
      const f = inp.files && inp.files[0]; if (!f) return;
      const rd = new FileReader();
      rd.onload = () => { let data; try { data = JSON.parse(String(rd.result)); } catch (e) { toast("这个文件不是有效的 JSON"); return; } cb(data); };
      rd.readAsText(f, "utf-8");
    });
    inp.click();
  }
  function clearBankState(id) { ["records", "progress", "exams", "days", "scope"].forEach((k) => store.del(id + ":" + k)); }
  async function switchBank(id) {
    try { await loadBank(id); } catch (e) { toast("题库载入失败：" + e.message, 4000); return false; }
    goHome();
    return true;
  }

  function openSettings() {
    openModal("<h2>设置 " + closeBtn + "</h2>" +
      '<div class="field"><span class="lbl">答对后自动下一题<span class="tip">答错会停留，方便看正确答案</span></span>' + seg("autoNext", settings.autoNext, [{ v: "off", l: "关" }, { v: "fast", l: "快" }, { v: "slow", l: "慢" }]) + "</div>" +
      '<div class="field"><span class="lbl">选项乱序<span class="tip">避免只记住「答案是 B」</span></span>' + seg("shuffle", settings.shuffle, [{ v: false, l: "关" }, { v: true, l: "开" }]) + "</div>" +
      '<div class="field"><span class="lbl">题目字号</span>' + seg("font", settings.font, [{ v: "sm", l: "小" }, { v: "md", l: "中" }, { v: "lg", l: "大" }]) + "</div>" +
      '<div class="field"><span class="lbl">动画<span class="tip">「自动」跟随系统的减少动态设置</span></span>' + seg("motion", settings.motion, [{ v: "auto", l: "自动" }, { v: "on", l: "开" }, { v: "off", l: "关" }]) + "</div>" +
      "<h3>进度</h3><p>进度只保存在这台设备的浏览器里。换设备前先导出，再到新设备导入即可接着练。</p>" +
      '<div class="data-row"><button class="btn sm" type="button" data-act="export">导出进度</button><button class="btn sm" type="button" data-act="import">导入进度</button><button class="btn sm danger" type="button" data-act="reset">重置本题库进度</button></div>' +
      "<h3>题库</h3><p>可以导入自己的题库 JSON，格式与本站题库相同（见 README）：支持单选、多选、判断、填空、简答。</p>" +
      '<div class="data-row"><button class="btn sm" type="button" data-act="import-bank">导入题库 JSON</button>' + (bank.custom ? '<button class="btn sm danger" type="button" data-act="remove-bank">移除当前题库</button>' : "") + "</div>" +
      '<p class="muted" style="margin-top:16px">版本 ' + APP_VERSION + " · 当前题库 " + bank.count + " 题</p>",
      async (e) => {
        const sv = segValue(e);
        if (sv) {
          settings[sv.key] = sv.value; saveSettings(); applySettings();
          if (sv.key === "shuffle" && session) { session.order = {}; saveSession(); if (current === "practice") refreshCard(false); }
          return;
        }
        const a = e.target.closest("[data-act]"); if (!a) return;
        const act = a.dataset.act;
        if (act === "export") {
          download("quiz-progress-" + bank.id + "-" + dayKey() + ".json", JSON.stringify({ app: NS, bank: bank.id, exportedAt: new Date().toISOString(), records, progress, exams, days, scope }, null, 1));
          toast("已导出进度文件");
        } else if (act === "import") {
          pickFile((data) => {
            if (!data || data.app !== NS || !data.records) { toast("这不是本站导出的进度文件"); return; }
            if (data.bank !== bank.id) { toast("这份进度属于另一份题库（" + data.bank + "），请先切换到对应题库"); return; }
            store.set(bkey("records"), data.records); store.set(bkey("progress"), plain(data.progress));
            store.set(bkey("exams"), toList(data.exams)); store.set(bkey("days"), plain(data.days)); store.set(bkey("scope"), plain(data.scope));
            loadState(); store.del("session");
            closeModal(false); goHome(); toast("已导入进度");
          });
        } else if (act === "reset") {
          const ok = await ask("重置进度？", "会清除本题库的作答记录、错题本、收藏和决赛模拟成绩，无法恢复。", "清除", "取消");
          if (!ok) return;
          clearBankState(bank.id); store.del("session"); loadState();
          goHome(); toast("已重置");
        } else if (act === "import-bank") {
          pickFile(async (data) => {
            let parsed;
            try { parsed = C.normalizeBank(data, {}); } catch (err) { toast(err.message, 4000); return; }
            const slug = String((data && !Array.isArray(data) && data.id) || Date.now()).replace(/[^\w-]/g, "_").slice(0, 40);
            const id = "custom-" + slug, custom = plain(store.get("customBanks", {}));
            custom[id] = { title: parsed.title === "题库" ? "导入的题库" : parsed.title, short: parsed.short === "题库" ? "导入的题库" : parsed.short, count: parsed.count, data };
            store.set("customBanks", custom);
            await loadIndex();
            closeModal(false);
            if (await switchBank(id)) toast("已导入 " + parsed.count + " 题" + (parsed.issues.length ? "，跳过 " + parsed.issues.length + " 道无效题" : ""), 3200);
          });
        } else if (act === "remove-bank") {
          const ok = await ask("移除这份题库？", "会一并删除它的作答记录。", "移除", "取消");
          if (!ok) return;
          const custom = plain(store.get("customBanks", {})); delete custom[bank.id]; store.set("customBanks", custom);
          clearBankState(bank.id); store.del("session");
          await loadIndex(); await switchBank(defaultBank);
        }
      });
  }

  function openHelp() {
    openModal("<h2>说明与快捷键 " + closeBtn + "</h2>" +
      "<p>手机上左右滑动题目可以换题，底部按钮打开答题卡。电脑上可以用键盘：</p>" +
      '<div class="kbd-list">' +
      "<span><kbd>A</kbd>–<kbd>E</kbd> 或 <kbd>1</kbd>–<kbd>9</kbd></span><span>选择选项；判断题 A 是「对」、B 是「错」</span>" +
      "<span><kbd>Enter</kbd> / <kbd>空格</kbd></span><span>提交、看答案、下一题（底部的主按钮）</span>" +
      "<span><kbd>1</kbd> / <kbd>2</kbd></span><span>看过参考答案后自评：答对 / 没答对</span>" +
      "<span><kbd>→</kbd> <kbd>←</kbd> 或 <kbd>J</kbd> <kbd>K</kbd></span><span>下一题 / 上一题</span>" +
      "<span><kbd>F</kbd></span><span>收藏或取消收藏</span><span><kbd>G</kbd></span><span>打开答题卡</span>" +
      "<span><kbd>T</kbd></span><span>切换深浅色</span><span><kbd>Esc</kbd></span><span>关闭面板</span><span><kbd>?</kbd></span><span>本说明</span></div>" +
      "<h3>题型</h3><p><b>填空</b>可以打字后提交，由系统逐空比对：不分大小写、全半角和简繁体，符号要写对；措辞不同但意思对时，可以点「改判为答对」。也可以不打字，口答后点「看答案」自评。<b>简答</b>没有自动判分，对照参考答案自评。</p>" +
      "<h3>模式</h3><p>顺序练习记住位置；智能复习先出答错的、没做过的和久未碰的题；错题本里的题连续答对 2 次移出；背题模式直接显示答案。同一道题连续答对两次算「已掌握」。离开练习时进度会保留，回到首页可以继续。</p>" +
      "<h3>决赛模拟</h3><p>必答轮每题 " + FINALS.pace.official.must + " 秒，答对 +10，答错或超时不扣分。抢答轮每题 " + FINALS.pace.official.buzz + " 秒，口答后自评，答对 +10、答错 −10。现场以最新公告和主持人指示为准。</p>");
  }

  /* ---------- 主题 ---------- */
  function toggleTheme() {
    const t = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", t);
    const meta = $("#meta-theme"); if (meta) meta.setAttribute("content", t === "dark" ? "#0e0f11" : "#f5f3ee");
    try { localStorage.setItem("theme", t); } catch (e) {}
  }

  /* ============================================================
     键盘与手势
     ============================================================ */
  function blankEnter(input) {
    const ins = $$("#stage .blank-in"), at = ins.indexOf(input);
    const empty = ins.find((el, i) => i > at && !el.value.trim());
    if (empty) empty.focus(); else commitCurrent();
  }
  function pickVisual(vi) { const b = $('#stage .opt[data-vi="' + vi + '"]'); if (b && !b.disabled) onPick(b); }
  function onKey(e) {
    if (e.isComposing || e.keyCode === 229 || modalOpen) return;      // 输入法选字时的按键不处理
    const tag = (e.target.tagName || "").toLowerCase(), typing = tag === "input" || tag === "textarea" || tag === "select";
    if (typing) {
      if (e.key === "Escape") e.target.blur();
      else if (e.key === "Enter" && e.target.classList.contains("blank-in")) { e.preventDefault(); blankEnter(e.target); }
      else if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && e.target.hasAttribute("data-short")) { e.preventDefault(); doAction("reveal"); }
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key;
    if (k === "?") { openHelp(); return; }
    if (k === "Escape") { closeSheet(); return; }
    if (k === "t" || k === "T") { toggleTheme(); return; }
    if (current !== "practice" || !session) return;
    const q = currentQ(), v = viewOf(q);
    if (v.revealed && (k === "1" || k === "2")) { doAction(k === "1" ? "judge-ok" : "judge-bad"); return; }
    if (/^[1-9]$/.test(k)) pickVisual(+k - 1);
    else if (/^[a-eA-E]$/.test(k)) pickVisual(k.toUpperCase().charCodeAt(0) - 65);
    else if (k === "ArrowRight" || k === "j" || k === "J") { if (!session.finals || v.done) next(); }
    else if (k === "ArrowLeft" || k === "k" || k === "K") prev();
    else if (k === "Enter" || k === " ") {
      if (e.target.closest && e.target.closest("button, a, summary")) return;      // 焦点在按钮上时，让按钮自己响应
      const main = $("#btn-main");
      if (v.revealed || main.hidden || main.disabled) return;                       // 自评要明确按 1 或 2，避免误判
      e.preventDefault(); doAction(main.dataset.act);
    }
    else if (k === "f" || k === "F") $("#btn-fav").click();
    else if (k === "g" || k === "G") { if (sheetOpen) closeSheet(); else openSheet(); }
  }

  function bindSwipe() {
    const stage = $("#stage");
    let start = null;
    stage.addEventListener("touchstart", (e) => {
      start = e.touches.length === 1 && !e.target.closest("input, textarea") ? { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() } : null;
    }, { passive: true });
    stage.addEventListener("touchend", (e) => {
      if (!start) return;
      const t = e.changedTouches[0], dx = t.clientX - start.x, dy = t.clientY - start.y, dt = Date.now() - start.t;
      start = null;
      if (Math.abs(dx) < 56 || Math.abs(dy) > Math.abs(dx) * 0.6 || dt > 700) return;
      if (!session || session.finals || sheetOpen || modalOpen || current !== "practice") return;
      if (window.getSelection && String(window.getSelection())) return;             // 正在选字时不换题
      if (dx < 0) { if (session.pos < session.ids.length - 1) next(); } else prev();
    }, { passive: true });
  }

  /* ---------- 事件绑定 ---------- */
  function bindEvents() {
    $("#modes").addEventListener("click", (e) => { const b = e.target.closest(".mode"); if (b) startSession(b.dataset.mode); });
    $("#finals").addEventListener("click", (e) => { const b = e.target.closest("[data-finals]"); if (b) openFinals(b.dataset.finals); });
    $("#lessons").addEventListener("click", (e) => {
      const b = e.target.closest(".lesson"); if (!b) return;
      const key = b.dataset.lesson;
      startSession("seq", { ids: bank.questions.filter((q) => q.lesson === key).map((q) => q.id), title: lessonShort(key) + " · 顺序练习" });
    });
    $("#resume").addEventListener("click", (e) => {
      const a = e.target.closest("[data-act]"); if (!a) return;
      if (a.dataset.act === "resume") resumeSession(); else { store.del("session"); renderHome(); }
    });
    $("#btn-scope").addEventListener("click", openScope);
    $("#btn-browse").addEventListener("click", openBrowse);
    $("#bank-select").addEventListener("change", (e) => switchBank(e.target.value));

    const stage = $("#stage");
    stage.addEventListener("click", (e) => {
      const opt = e.target.closest(".opt"); if (opt && !opt.disabled) { onPick(opt); return; }
      const act = e.target.closest("[data-act]"); if (act) doAction(act.dataset.act);
    });
    stage.addEventListener("input", (e) => {
      if (e.target.classList.contains("blank-in")) fitBlank(e.target);
      cancelAutoNext();
    });
    $("#btn-main").addEventListener("click", (e) => doAction(e.currentTarget.dataset.act));
    $("#btn-alt").addEventListener("click", (e) => doAction(e.currentTarget.dataset.act));
    $("#btn-prev").addEventListener("click", prev);
    $("#btn-fav").addEventListener("click", () => {
      if (!session) return;
      toggleFav(currentQ().id, $("#btn-fav"));
      syncDraft(); refreshCard(false); updateChrome(); updateCell(session.pos);
    });
    $("#btn-sheet").addEventListener("click", () => (sheetOpen ? closeSheet() : openSheet()));
    $("#btn-sheet-close").addEventListener("click", closeSheet);
    scrim.addEventListener("click", closeSheet);
    $("#sheet-grid").addEventListener("click", (e) => { const c = e.target.closest(".cell"); if (c && !c.disabled) goTo(+c.dataset.i); });
    $("#btn-finish").addEventListener("click", () => { closeSheet(); if (session && session.finals) exitPractice(); else finish(); });
    $("#btn-exit").addEventListener("click", exitPractice);
    $("#btn-result-home").addEventListener("click", goHome);
    $("#btn-browse-home").addEventListener("click", goHome);
    $("#btn-settings").addEventListener("click", openSettings);
    $("#btn-help").addEventListener("click", openHelp);
    $("#btn-theme").addEventListener("click", toggleTheme);

    $("#result-actions").addEventListener("click", (e) => { const b = e.target.closest("[data-i]"); if (b && resultActions[+b.dataset.i]) resultActions[+b.dataset.i].fn(); });
    const favClick = (e) => { const f = e.target.closest("[data-fav]"); if (!f) return false; f.classList.toggle("on", toggleFav(f.dataset.fav, f)); return true; };
    $("#review-list").addEventListener("click", favClick);

    let st = 0;
    $("#search").addEventListener("input", (e) => { clearTimeout(st); st = setTimeout(() => { browse.q = e.target.value.trim(); applyBrowse(); }, 140); });
    $("#browse-lesson").addEventListener("change", (e) => { browse.lesson = e.target.value; applyBrowse(); });
    $("#browse-status").addEventListener("click", (e) => {
      const b = e.target.closest("button"); if (!b) return;
      browse.status = b.dataset.v;
      $$("#browse-status button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      applyBrowse();
    });
    $("#browse-types").addEventListener("click", (e) => {
      const b = e.target.closest("[data-type]"); if (!b) return;
      const at = browse.types.indexOf(b.dataset.type);
      if (at < 0) browse.types.push(b.dataset.type); else browse.types.splice(at, 1);
      b.setAttribute("aria-pressed", String(at < 0));
      applyBrowse();
    });
    $("#toggle-answers").addEventListener("click", () => {
      settings.browseAnswers = !settings.browseAnswers; saveSettings();
      $("#toggle-answers").setAttribute("aria-pressed", String(settings.browseAnswers));
      $("#browse-list").dataset.answers = settings.browseAnswers ? "1" : "0";
    });
    $("#browse-list").addEventListener("click", (e) => {
      if (favClick(e)) { if (browse.status === "fav") applyBrowse(); return; }
      const g = e.target.closest("[data-go]");
      if (g) startSession("seq", { ids: browse.visible.slice(), startId: g.dataset.go, title: "浏览列表 · 顺序练习" });
    });

    modal.addEventListener("cancel", (e) => { e.preventDefault(); closeModal(false); });
    modal.addEventListener("close", () => { if (modalOpen) closeModal(false); });      // 浏览器自行关闭时保持状态一致
    modal.addEventListener("click", (e) => {
      if (e.target === modal) { closeModal(false); return; }
      const c = e.target.closest("[data-close]");
      if (c) { closeModal(c.dataset.close === "1"); return; }
      if (modalClick) modalClick(e);
    });

    document.addEventListener("keydown", onKey);
    bindSwipe();
    // 切到后台或关闭页面前，把还没提交的输入也存下来
    const persist = () => { if (session && current === "practice") { syncDraft(); saveSession(); } };
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") persist(); });
    window.addEventListener("pagehide", persist);
  }

  /* ---------- 启动 ---------- */
  function registerServiceWorker() {
    if (!("serviceWorker" in navigator) || !/^https?:$/.test(location.protocol)) return;
    navigator.serviceWorker.register("./sw.js").then(() => {
      // 把其余题库也取一遍，让它们进入离线缓存
      banksIndex.forEach((b) => { if (!b.custom && b.id !== bank.id) { fetch("./data/" + b.file).catch(() => {}); if (b.notesFile) fetch("./data/" + b.notesFile).catch(() => {}); } });
    }).catch(() => {});
  }
  async function init() {
    applySettings();
    try { if (!history.state || !history.state.quiz) history.replaceState({ quiz: "home" }, ""); } catch (e) {}
    bindEvents();
    try {
      await loadIndex();
      await loadBank(new URLSearchParams(location.search).get("bank") || store.get("lastBank", null));
    } catch (e) {
      $("#hero-lead").innerHTML = "题库载入失败：" + esc(e.message) + "<br>如果是直接双击打开的文件，请改用本地服务器，例如 <code>python -m http.server</code>。";
      return;
    }
    const saved = store.get("session", null);
    if (usable(saved) && !saved.paused) {            // 做题途中刷新或被系统回收：直接回到那道题
      session = hydrate(saved);
      enterPractice();
    } else goHome();
    registerServiceWorker();
  }
  init();
})();
