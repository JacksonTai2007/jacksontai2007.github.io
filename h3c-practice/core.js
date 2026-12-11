/* ============================================================
   core.js — 题库规范化、判分与选题
   全部是纯函数，不碰 DOM、不读写存储。
   浏览器里挂在 window.QuizCore；Node 里用 require 取得（见 tests/）。
   ============================================================ */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.QuizCore = api;
})(typeof self !== "undefined" ? self : globalThis, function () {
  "use strict";

  const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const TYPE_ORDER = ["single", "multi", "tf", "blank", "short"];
  const TYPE_LABEL = { single: "单选", multi: "多选", tf: "判断", blank: "填空", short: "填空 / 简答" };

  // 题干里的填空占位：连续两个以上的半角或全角下划线
  const HOLE = /[_＿]{2,}/;
  const HOLE_G = /[_＿]{2,}/g;

  const TYPE_ALIASES = {
    single: "single", single_choice: "single", radio: "single", choice: "single",
    multi: "multi", multiple: "multi", multiple_choice: "multi", multi_choice: "multi", checkbox: "multi",
    tf: "tf", true_false: "tf", truefalse: "tf", judge: "tf", judgment: "tf", judgement: "tf", boolean: "tf",
    blank: "blank", fill_blank: "blank", fill_in_blank: "blank", fill: "blank", completion: "blank", text: "blank",
    short: "short", short_answer: "short", essay: "short", qa: "short", review: "short",
  };
  const TRUE_WORDS = ["true", "t", "yes", "y", "对", "對", "正确", "正確", "是", "√", "✓", "✔"];
  const FALSE_WORDS = ["false", "f", "no", "n", "错", "錯", "错误", "錯誤", "否", "×", "✗", "✘"];

  const fail = (msg) => { throw new Error(msg); };
  const countHoles = (stem) => (stem.match(HOLE_G) || []).length;

  /* ---------- 文本归一化（填空判分用） ---------- */

  // 可选的异体字折叠表（繁体 → 简体），由 setVariantPairs 注入；没有注入时原样返回。
  let variants = null;
  function setVariantPairs(pairs) {
    variants = new Map();
    const chars = Array.from(String(pairs || ""));
    for (let i = 0; i + 1 < chars.length; i += 2) variants.set(chars[i], chars[i + 1]);
    return variants.size;
  }
  const foldVariants = (s) => (variants ? s.replace(/[㐀-鿿]/g, (c) => variants.get(c) || c) : s);

  const WRAP_QUOTES = /^[「『“‘"'`《〈]+|[」』”’"'`》〉]+$/g;
  const TAIL_PUNCT = /[。.，,；;、！!？?：:]+$/;

  // 全半角、大小写、空白、首尾引号与句末标点都不影响判分；括号与符号保留，
  // 因为 {{var1}}、response.json()、{} 这类答案靠符号区分。
  function normText(value) {
    const base = foldVariants(String(value == null ? "" : value).normalize("NFKC").toLowerCase().replace(/\s+/g, ""));
    const trimmed = base.replace(WRAP_QUOTES, "").replace(TAIL_PUNCT, "").replace(WRAP_QUOTES, "");
    return trimmed || base;
  }
  function matchBlank(accepted, value) {
    const v = normText(value);
    return !!v && accepted.some((a) => normText(a) === v);
  }

  /* ---------- 题目规范化 ---------- */

  function toBool(v) {
    if (typeof v === "boolean") return v;
    if (typeof v !== "string") return null;
    const s = v.trim().toLowerCase();
    if (TRUE_WORDS.includes(s)) return true;
    if (FALSE_WORDS.includes(s)) return false;
    return null;
  }

  // 选项既可以是 ["甲", "乙"]，也可以是 { A: "甲", B: "乙" }
  function readOptions(raw) {
    if (Array.isArray(raw)) {
      return {
        keys: raw.map((_, i) => LETTERS[i] || String(i + 1)),
        texts: raw.map((o) => String(o && typeof o === "object" ? (o.text != null ? o.text : o.label) || "" : o == null ? "" : o).trim()),
      };
    }
    if (raw && typeof raw === "object") {
      const keys = Object.keys(raw);
      return { keys: keys.map((k) => k.trim().toUpperCase()), texts: keys.map((k) => String(raw[k] == null ? "" : raw[k]).trim()) };
    }
    return { keys: [], texts: [] };
  }

  // 答案可以是选项键（"B"）或 0 起算的索引。无效时返回 -1，绝不悄悄当成第一项。
  function optionIndex(opts, answer) {
    if (Number.isInteger(answer)) return answer >= 0 && answer < opts.texts.length ? answer : -1;
    const s = String(answer == null ? "" : answer).trim().toUpperCase();
    if (!s) return -1;
    const byKey = opts.keys.indexOf(s);
    if (byKey >= 0) return byKey;
    const byLetter = s.length === 1 ? LETTERS.indexOf(s) : -1;
    return byLetter >= 0 && byLetter < opts.texts.length ? byLetter : -1;
  }
  function optionIndices(opts, answer) {
    let list = answer;
    if (typeof answer === "string") list = Array.from(answer.replace(/[\s,，、;；|/]+/g, ""));
    if (!Array.isArray(list) || !list.length) return [];
    const out = list.map((a) => optionIndex(opts, a));
    return out.includes(-1) ? [] : Array.from(new Set(out)).sort((a, b) => a - b);
  }

  function resolveType(q, opts, stem) {
    const key = String(q.type == null ? "" : q.type).trim().toLowerCase().replace(/[\s-]+/g, "_");
    if (TYPE_ALIASES[key]) return TYPE_ALIASES[key];
    if (opts.texts.length >= 2) {
      const many = (Array.isArray(q.answers) && q.answers.length > 1) || (Array.isArray(q.answer) && q.answer.length > 1);
      return many ? "multi" : "single";
    }
    if (toBool(q.answer) !== null) return "tf";
    if (Array.isArray(q.answer) || Array.isArray(q.acceptedAnswers) || HOLE.test(stem)) return "blank";
    return "short";
  }

  // 每个空一组可接受的写法，第一个是标准写法
  function readBlanks(q, stem, id) {
    const holes = countHoles(stem), a = q.answer;
    let groups;
    if (Array.isArray(q.acceptedAnswers) && q.acceptedAnswers.length) groups = [q.acceptedAnswers];
    else if (Array.isArray(a) && a.length && a.every(Array.isArray)) groups = a;
    else if (Array.isArray(a) && a.length) groups = holes > 1 && a.length === holes ? a.map((x) => [x]) : [a];
    else if (a != null && a !== "" && !Array.isArray(a)) groups = [[a]];
    else if (q.answerText) groups = [[q.answerText]];
    else groups = [];
    groups = groups.map((g) => Array.from(new Set(g.map((x) => String(x == null ? "" : x).trim()).filter(Boolean))));
    if (!groups.length || groups.some((g) => !g.length)) fail("题目 " + id + "：填空题缺少答案");
    return groups;
  }

  function lessonKey(q) {
    const v = q.lesson != null ? q.lesson : q.chapter != null ? q.chapter : q.unit != null ? q.unit : q.section;
    return v == null ? "" : String(v).trim();
  }

  function readImages(value) {
    return Array.isArray(value) ? value.filter((src) =>
      typeof src === "string" && /^data:image\/(?:png|jpe?g|gif|webp|bmp|x-ms-bmp);base64,[a-z\d+/]+=*$/i.test(src)) : [];
  }

  function normalizeQuestion(q, index, notes) {
    if (!q || typeof q !== "object" || Array.isArray(q)) fail("第 " + (index + 1) + " 条不是有效的题目");
    const id = String(q.id == null ? index + 1 : q.id).trim();
    const stem = String(q.question != null ? q.question : q.stem != null ? q.stem : "").trim();
    if (!id) fail("第 " + (index + 1) + " 条缺少题号");
    if (!stem) fail("题目 " + id + "：缺少题干");

    const opts = readOptions(q.options);
    const type = resolveType(q, opts, stem);
    const ownNote = q.note != null ? q.note : q.explain != null ? q.explain : q.explanation;
    const out = {
      id, lesson: lessonKey(q), type, stem,
      historical: q.historical === true,
      images: readImages(q.images), noteImages: readImages(q.explanationImages),
      options: [], answer: null, answers: [], truth: null, blanks: [], holes: 0, reference: "",
      note: String(ownNote != null && ownNote !== "" ? ownNote : (notes && notes[id]) || "").trim(),
    };

    if (type === "single" || type === "multi") {
      if (opts.texts.length < 2 || opts.texts.some((t) => !t)) fail("题目 " + id + "：选择题至少需要两个非空选项");
      out.options = opts.texts;
      if (type === "single") {
        out.answer = optionIndex(opts, q.answer);
        if (out.answer < 0) fail("题目 " + id + "：答案「" + q.answer + "」不在选项里");
        out.answers = [out.answer];
      } else {
        out.answers = optionIndices(opts, Array.isArray(q.answers) && q.answers.length ? q.answers : q.answer);
        if (!out.answers.length) fail("题目 " + id + "：多选题答案无效");
      }
    } else if (type === "tf") {
      out.truth = toBool(q.answer);
      if (out.truth === null) fail("题目 " + id + "：判断题答案应为 true 或 false");
    } else if (type === "blank") {
      out.blanks = readBlanks(q, stem, id);
      out.holes = countHoles(stem);
    } else {
      const ref = Array.isArray(q.answer) ? q.answer.join("\n") : q.answer != null ? q.answer : q.answerText != null ? q.answerText : q.reference;
      out.reference = String(ref == null ? "" : ref).trim();
      if (!out.reference) fail("题目 " + id + "：简答题缺少参考答案");
    }
    return out;
  }

  // raw：题目数组，或带 questions 数组的对象。meta：题库清单里的标题、章节名称、口径备注等。
  // 个别题目无效时跳过并记入 issues，整份题库没有可用题目才抛错。
  function normalizeBank(raw, meta) {
    meta = meta || {};
    const src = Array.isArray(raw) ? { questions: raw } : raw;
    if (!src || typeof src !== "object" || !Array.isArray(src.questions)) fail("题库格式无效：需要题目数组，或带 questions 数组的对象");
    const notes = Object.assign({}, src.notes, meta.notes);
    const questions = [], issues = [], seen = new Set();
    src.questions.forEach((q, i) => {
      try {
        const n = normalizeQuestion(q, i, notes);
        if (seen.has(n.id)) fail("题号重复：" + n.id);
        seen.add(n.id);
        questions.push(n);
      } catch (e) {
        issues.push({ index: i, id: q && q.id != null ? String(q.id) : "", message: e.message });
      }
    });
    if (!questions.length) fail(issues.length ? "题库里没有可用的题目（" + issues[0].message + "）" : "题库里没有题目");

    const titles = Object.assign({}, src.lessons, meta.lessons);
    const lessons = [], byKey = new Map();
    questions.forEach((q) => {
      if (!q.lesson) return;
      if (!byKey.has(q.lesson)) { const l = { key: q.lesson, title: String(titles[q.lesson] || ""), count: 0 }; byKey.set(q.lesson, l); lessons.push(l); }
      byKey.get(q.lesson).count++;
    });
    const types = TYPE_ORDER.filter((t) => questions.some((q) => q.type === t));
    const pick = (k, d) => String(meta[k] != null ? meta[k] : src[k] != null ? src[k] : d);
    const title = pick("title", "题库");
    return {
      id: pick("id", "bank"), title, short: pick("short", title), kicker: pick("kicker", ""),
      description: pick("description", ""), disclaimer: pick("disclaimer", ""),
      questions, lessons, types, issues, count: questions.length,
    };
  }

  /* ---------- 判分与文字表示 ---------- */

  // ok：true / false；简答题没有自动判分，返回 null，由使用者自评。
  function grade(q, resp) {
    switch (q.type) {
      case "single":
        return { ok: Number.isInteger(resp) && resp === q.answer };
      case "multi": {
        if (!Array.isArray(resp)) return { ok: false };
        const a = Array.from(new Set(resp)).sort((x, y) => x - y);
        return { ok: a.length === q.answers.length && a.every((v, i) => v === q.answers[i]) };
      }
      case "tf":
        return { ok: typeof resp === "boolean" && resp === q.truth };
      case "blank": {
        const vals = Array.isArray(resp) ? resp : [resp];
        const parts = q.blanks.map((accepted, i) => matchBlank(accepted, vals[i]));
        return { ok: parts.every(Boolean), parts };
      }
      default:
        return { ok: null };
    }
  }

  // 是否已经给出可以提交的作答
  function hasResponse(q, resp) {
    if (q.type === "single") return Number.isInteger(resp);
    if (q.type === "multi") return Array.isArray(resp) && resp.length > 0;
    if (q.type === "tf") return typeof resp === "boolean";
    if (q.type === "blank") return Array.isArray(resp) && resp.some((s) => String(s == null ? "" : s).trim());
    return typeof resp === "string" && !!resp.trim();
  }

  const questionLabel = (q) => (/^\d+$/.test(q.id) ? "第 " + q.id + " 题" : q.id);
  function optionLabel(q, i, order) {
    const vi = order ? order.indexOf(i) : i;
    return (LETTERS[vi] || String(vi + 1)) + ". " + q.options[i];
  }
  function answerText(q, order) {
    if (q.type === "single" || q.type === "multi") {
      const vis = (i) => (order ? order.indexOf(i) : i);
      return q.answers.slice().sort((a, b) => vis(a) - vis(b)).map((i) => optionLabel(q, i, order)).join("；");
    }
    if (q.type === "tf") return q.truth ? "对" : "错";
    if (q.type === "blank") return q.blanks.map((g) => g[0]).join("；");
    return q.reference;
  }
  function responseText(q, resp, order) {
    if (resp == null) return "";
    if (q.type === "single") return Number.isInteger(resp) ? optionLabel(q, resp, order) : "";
    if (q.type === "multi") {
      const vis = (i) => (order ? order.indexOf(i) : i);
      return Array.isArray(resp) ? resp.slice().sort((a, b) => vis(a) - vis(b)).map((i) => optionLabel(q, i, order)).join("；") : "";
    }
    if (q.type === "tf") return typeof resp === "boolean" ? (resp ? "对" : "错") : "";
    if (q.type === "blank") {
      const vals = Array.isArray(resp) ? resp : [];
      return vals.some((s) => String(s || "").trim()) ? q.blanks.map((_, i) => String(vals[i] || "").trim() || "（空）").join("；") : "";
    }
    return String(resp).trim();
  }

  /* ---------- 作答记录 ---------- */

  const newRecord = () => ({ seen: 0, correct: 0, wrong: 0, streak: 0, last: 0, lastOk: null, fav: false, mastered: false });

  // 记一次作答。错过的题连续答对 2 次才移出错题本；之后再错会重新进入。
  function applyAnswer(r, ok, now) {
    r.seen++; r.last = now; r.lastOk = ok;
    if (ok) {
      r.correct++; r.streak++;
      if (r.wrong > 0 && !r.mastered && r.streak >= 2) { r.mastered = true; return "mastered"; }
    } else {
      r.wrong++; r.streak = 0;
      if (r.mastered) { r.mastered = false; return "unmastered"; }
    }
    return null;
  }
  const isWrong = (r) => !!r && r.wrong > 0 && !r.mastered;
  const isFav = (r) => !!r && !!r.fav;
  const isNew = (r) => !r || !r.seen;

  // 掌握程度：0 未练 · 1 上次答错 · 2 答对一次 · 3 连续答对两次以上
  function levelOf(r) {
    if (!r || !r.seen) return 0;
    if (r.lastOk === false || !r.streak) return 1;
    return r.streak >= 2 ? 3 : 2;
  }

  // 读回本地或导入的记录时做一次清洗：丢掉题库里没有的题号，修正类型不对的字段。
  function sanitizeRecords(raw, validIds) {
    const out = {};
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
    const num = (v) => (Number.isFinite(v) && v >= 0 ? v : 0);
    Object.keys(raw).forEach((id) => {
      const r = raw[id];
      if (!validIds.has(id) || !r || typeof r !== "object") return;
      out[id] = {
        seen: num(r.seen), correct: num(r.correct), wrong: num(r.wrong), streak: num(r.streak), last: num(r.last),
        lastOk: typeof r.lastOk === "boolean" ? r.lastOk : null, fav: !!r.fav, mastered: !!r.mastered,
      };
    });
    return out;
  }

  function bankStats(questions, records) {
    const s = { total: questions.length, seen: 0, correct: 0, wrong: 0, wrongBook: 0, fav: 0, mastered: 0, levels: [0, 0, 0, 0] };
    questions.forEach((q) => {
      const r = records[q.id];
      s.levels[levelOf(r)]++;
      if (isFav(r)) s.fav++;
      if (!r || !r.seen) return;
      s.seen++; s.correct += r.correct; s.wrong += r.wrong;
      if (isWrong(r)) s.wrongBook++;
    });
    s.mastered = s.levels[3];
    s.answered = s.correct + s.wrong;
    s.accuracy = s.answered ? Math.round((s.correct / s.answered) * 100) : 0;
    return s;
  }

  /* ---------- 选题 ---------- */

  function shuffle(list, rand) {
    rand = rand || Math.random;
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  // 空数组表示不限制
  function inScope(q, scope) {
    if (!scope) return true;
    if (scope.lessons && scope.lessons.length && !scope.lessons.includes(q.lesson)) return false;
    if (scope.types && scope.types.length && !scope.types.includes(q.type)) return false;
    return true;
  }

  // 智能复习：上次答错的最先出，其次是没做过的、只答对过一次的，最后抽查久未碰的已掌握题。
  function smartPick(questions, records, n, now, rand) {
    rand = rand || Math.random;
    const DAY = 864e5;
    const scored = questions.map((q) => {
      const r = records[q.id];
      let s;
      if (!r || !r.seen) s = 3;
      else {
        const stale = Math.min(3, Math.max(0, (now - r.last) / DAY));
        if (r.lastOk === false || !r.streak) s = 6 + Math.min(r.wrong, 3);
        else if (r.streak < 2) s = 2 + stale * 0.4;
        else s = stale * 0.5;
        if (isWrong(r)) s += 1.5;
      }
      return { id: q.id, s: s + rand() * 0.5 };
    });
    scored.sort((a, b) => b.s - a.s);
    return scored.slice(0, n).map((x) => x.id);
  }

  // 决赛两轮的题型分工：必答抽客观题，抢答抽口答题
  const ROUND_TYPES = { must: ["single", "multi", "tf"], buzz: ["blank", "short"] };
  const roundPool = (questions, round) => questions.filter((q) => ROUND_TYPES[round].includes(q.type));

  return {
    LETTERS, TYPE_ORDER, TYPE_LABEL, HOLE, HOLE_G, ROUND_TYPES,
    setVariantPairs, normText, matchBlank,
    normalizeQuestion, normalizeBank,
    grade, hasResponse, questionLabel, optionLabel, answerText, responseText,
    newRecord, applyAnswer, isWrong, isFav, isNew, levelOf, sanitizeRecords, bankStats,
    shuffle, inScope, smartPick, roundPool,
  };
});
