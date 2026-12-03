/* 运行：node --test tests/core.test.js */
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const C = require("../core.js");

const dataDir = path.join(__dirname, "..", "data");
const readJson = (name) => JSON.parse(fs.readFileSync(path.join(dataDir, name), "utf8"));
const index = readJson("index.json");
const entry = index.banks.find((b) => b.id === index.defaultBank);
const raw = readJson(entry.file);
const notes = readJson(entry.notesFile);
const bank = C.normalizeBank(raw, Object.assign({}, entry, { notes }));
const byId = new Map(bank.questions.map((q) => [q.id, q]));

test("随站题库：136 题全部可用", () => {
  assert.equal(bank.count, 136);
  assert.deepEqual(bank.issues, []);
  assert.equal(entry.count, bank.count, "index.json 里的题数要与题库一致");
  const count = (t) => bank.questions.filter((q) => q.type === t).length;
  assert.deepEqual([count("single"), count("tf"), count("blank"), count("short")], [40, 40, 40, 16]);
  assert.deepEqual(bank.types, ["single", "tf", "blank", "short"]);
});

test("随站题库：8 课，每课 17 题，课名齐全", () => {
  assert.equal(bank.lessons.length, 8);
  bank.lessons.forEach((l) => {
    assert.equal(l.count, 17, "第 " + l.key + " 课");
    assert.ok(l.title, "第 " + l.key + " 课缺少课名");
  });
});

test("随站题库：每道题的答案都有效", () => {
  bank.questions.forEach((q) => {
    if (q.type === "single") {
      assert.equal(q.options.length, 4, q.id);
      assert.ok(q.answer >= 0 && q.answer < 4, q.id);
    } else if (q.type === "tf") {
      assert.equal(typeof q.truth, "boolean", q.id);
    } else if (q.type === "blank") {
      assert.equal(q.holes, q.blanks.length, q.id + " 的空格数与答案组数不一致");
      q.blanks.forEach((g) => assert.ok(g.length >= 1, q.id));
    } else {
      assert.ok(q.reference.length > 10, q.id);
    }
  });
});

test("随站题库：与原始 JSON 逐题核对答案", () => {
  raw.forEach((src) => {
    const q = byId.get(src.id);
    assert.ok(q, src.id);
    assert.equal(q.stem, src.question);
    assert.equal(q.lesson, String(src.lesson));
    if (src.type === "single_choice") {
      assert.equal(q.options[q.answer], src.options[src.answer], src.id);
      assert.deepEqual(q.options, Object.values(src.options), src.id);
    } else if (src.type === "true_false") {
      assert.equal(q.truth, src.answer, src.id);
    } else if (src.type === "fill_blank") {
      assert.deepEqual(q.blanks, src.answer, src.id);
    } else {
      assert.equal(q.reference, src.answer, src.id);
    }
  });
});

test("口径备注都挂在存在的题目上", () => {
  Object.keys(notes).forEach((id) => {
    assert.ok(byId.has(id), "备注指向不存在的题目 " + id);
    assert.equal(byId.get(id).note, notes[id]);
  });
});

test("单选与判断判分", () => {
  const q = byId.get("1-01");                       // 答案 A
  assert.equal(C.grade(q, 0).ok, true);
  assert.equal(C.grade(q, 1).ok, false);
  assert.equal(C.grade(q, null).ok, false);
  const t = byId.get("1-07");                       // 答案：错
  assert.equal(C.grade(t, false).ok, true);
  assert.equal(C.grade(t, true).ok, false);
  assert.equal(C.grade(t, undefined).ok, false);
});

test("填空判分：逐空比对，接受题库列出的各种写法", () => {
  const q = byId.get("1-11");
  assert.deepEqual(C.grade(q, ["感知环境", "做出决策"]), { ok: true, parts: [true, true] });
  assert.deepEqual(C.grade(q, ["感知", "规划"]), { ok: true, parts: [true, true] });
  assert.deepEqual(C.grade(q, ["感知环境", "聊天"]), { ok: false, parts: [true, false] });
  assert.deepEqual(C.grade(q, ["", ""]), { ok: false, parts: [false, false] });
  assert.deepEqual(C.grade(q, ["做出决策", "感知环境"]).ok, false, "顺序颠倒按错算，由使用者自行改判");
  const three = byId.get("3-12");
  assert.deepEqual(C.grade(three, ["Reason", "act", "observe"]).parts, [true, true, true]);
});

test("填空判分：大小写、全半角、空白与句末标点不影响结果，符号要写对", () => {
  assert.equal(C.grade(byId.get("8-11"), ["content-type"]).ok, true);
  assert.equal(C.grade(byId.get("8-11"), [" Content-Type。"]).ok, true);
  assert.equal(C.grade(byId.get("8-14"), ["response.json()"]).ok, true);
  assert.equal(C.grade(byId.get("8-14"), ["response.json"]).ok, false);
  assert.equal(C.grade(byId.get("2-14"), ["｛｛var1｝｝"]).ok, true);
  assert.equal(C.grade(byId.get("2-14"), ["var1"]).ok, false);
  assert.equal(C.grade(byId.get("3-14"), ["６：００", "18：00"]).ok, true);
  assert.equal(C.grade(byId.get("8-12"), ["{}"]).ok, true);
  assert.equal(C.grade(byId.get("5-15"), ["json等结构化数据"]).ok, true);
  assert.equal(C.grade(byId.get("4-14"), ["「专属聊天窗口」"]).ok, true);
});

test("简答题不自动判分", () => {
  assert.equal(C.grade(byId.get("1-16"), "随便写").ok, null);
});

test("作答与答案的文字表示", () => {
  assert.equal(C.answerText(byId.get("1-01")), "A. 年龄");
  assert.equal(C.answerText(byId.get("1-07")), "错");
  assert.equal(C.answerText(byId.get("1-13")), "简介；开场白");
  assert.equal(C.responseText(byId.get("1-01"), 2), "C. 名称");
  assert.equal(C.responseText(byId.get("1-13"), ["简介", ""]), "简介；（空）");
  assert.equal(C.responseText(byId.get("1-13"), ["", ""]), "");
  // 选项乱序后，字母按屏幕上的位置显示
  assert.equal(C.answerText(byId.get("1-01"), [3, 2, 1, 0]), "D. 年龄");
  assert.equal(C.questionLabel({ id: "12" }), "第 12 题");
  assert.equal(C.questionLabel({ id: "1-01" }), "1-01");
});

test("无效题目被跳过并说明原因，不会悄悄把答案当成 A", () => {
  const b = C.normalizeBank([
    { id: "ok", type: "single_choice", question: "有效题", options: { A: "甲", B: "乙" }, answer: "B" },
    { id: "bad-answer", type: "single_choice", question: "答案不在选项里", options: { A: "甲", B: "乙" }, answer: "E" },
    { id: "no-answer", type: "single_choice", question: "没有答案", options: { A: "甲", B: "乙" } },
    { id: "ok", type: "true_false", question: "题号重复", answer: true },
    { id: "tf-bad", type: "true_false", question: "判断题答案不是布尔值", answer: "也许" },
    { id: "blank-bad", type: "fill_blank", question: "＿＿没有答案", answer: [[]] },
    { id: "no-stem", type: "true_false", answer: true },
  ]);
  assert.equal(b.count, 1);
  assert.equal(b.questions[0].answer, 1);
  assert.deepEqual(b.issues.map((i) => i.id), ["bad-answer", "no-answer", "ok", "tf-bad", "blank-bad", "no-stem"]);
  assert.throws(() => C.normalizeBank([{ id: 1, question: "", answer: true }]), /没有可用的题目/);
  assert.throws(() => C.normalizeBank({ title: "空" }), /题库格式无效/);
});

test("兼容旧版题库格式与多选题", () => {
  const b = C.normalizeBank({
    title: "旧格式",
    questions: [
      { id: 1, stem: "旧单选，空格用 ____ 表示", options: ["甲", "乙", "丙"], answer: 1, explain: "解析" },
      { id: 2, stem: "字母答案", options: ["甲", "乙"], answer: "b" },
      { id: 3, stem: "多选", type: "multi", options: ["甲", "乙", "丙"], answers: [2, 0] },
      { id: 4, type: "multiple_choice", question: "多选字母串", options: { A: "甲", B: "乙", C: "丙" }, answer: "AC" },
      { id: 5, type: "text", stem: "旧填答", acceptedAnswers: ["HTTP", "超文本传输协议"] },
      { id: 6, question: "没写题型的判断", answer: false },
      { id: 7, question: "没写题型的简答", answer: "参考答案在这里" },
    ],
  });
  assert.deepEqual(b.issues, []);
  const [a, bb, c, d, e, f, g] = b.questions;
  assert.equal(a.type, "single"); assert.equal(a.answer, 1); assert.equal(a.note, "解析"); assert.equal(a.id, "1");
  assert.equal(bb.answer, 1);
  assert.deepEqual(c.answers, [0, 2]);
  assert.equal(C.grade(c, [2, 0]).ok, true);
  assert.equal(C.grade(c, [0]).ok, false);
  assert.equal(C.grade(c, [0, 1, 2]).ok, false);
  assert.deepEqual(d.answers, [0, 2]);
  assert.equal(C.answerText(d), "A. 甲；C. 丙");
  assert.equal(e.type, "blank"); assert.equal(C.grade(e, ["http"]).ok, true);
  assert.equal(f.type, "tf"); assert.equal(f.truth, false);
  assert.equal(g.type, "short");
  assert.deepEqual(b.lessons, []);
});

test("作答记录：连续答对两次移出错题本，再错重新进入", () => {
  const r = C.newRecord();
  assert.equal(C.levelOf(r), 0);
  assert.equal(C.applyAnswer(r, false, 1), null);
  assert.ok(C.isWrong(r)); assert.equal(C.levelOf(r), 1);
  assert.equal(C.applyAnswer(r, true, 2), null);
  assert.ok(C.isWrong(r), "只对一次还留在错题本"); assert.equal(C.levelOf(r), 2);
  assert.equal(C.applyAnswer(r, true, 3), "mastered");
  assert.ok(!C.isWrong(r)); assert.equal(C.levelOf(r), 3);
  assert.equal(C.applyAnswer(r, false, 4), "unmastered");
  assert.ok(C.isWrong(r));
  assert.deepEqual([r.seen, r.correct, r.wrong, r.streak], [4, 2, 2, 0]);
});

test("记录清洗：丢掉未知题号与坏字段", () => {
  const out = C.sanitizeRecords({
    "1-01": { seen: 3, correct: 2, wrong: 1, streak: "x", last: -5, lastOk: "yes", fav: 1, mastered: 0 },
    "9-99": { seen: 1 },
    "1-02": null,
  }, new Set(["1-01", "1-02"]));
  assert.deepEqual(out, { "1-01": { seen: 3, correct: 2, wrong: 1, streak: 0, last: 0, lastOk: null, fav: true, mastered: false } });
  assert.deepEqual(C.sanitizeRecords([1, 2], new Set()), {});
});

test("范围筛选与统计", () => {
  const scope = { lessons: ["3", "4"], types: ["blank"] };
  const picked = bank.questions.filter((q) => C.inScope(q, scope));
  assert.equal(picked.length, 10);
  assert.equal(bank.questions.filter((q) => C.inScope(q, { lessons: [], types: [] })).length, 136);
  const records = { "1-01": Object.assign(C.newRecord(), { seen: 2, correct: 2, streak: 2, lastOk: true }),
                    "1-02": Object.assign(C.newRecord(), { seen: 1, wrong: 1, lastOk: false, fav: true }) };
  const s = C.bankStats(bank.questions, records);
  assert.deepEqual([s.total, s.seen, s.mastered, s.wrongBook, s.fav, s.accuracy], [136, 2, 1, 1, 1, 67]);
  assert.deepEqual(s.levels, [134, 1, 0, 1]);
});

test("智能复习：先出上次答错的，再出没做过的，已掌握的排最后", () => {
  const qs = bank.questions.slice(0, 6), now = 1e12;
  const rec = (o) => Object.assign(C.newRecord(), { seen: 1, last: now }, o);
  const records = {
    [qs[0].id]: rec({ correct: 2, streak: 2, lastOk: true }),
    [qs[1].id]: rec({ wrong: 1, lastOk: false }),
    [qs[2].id]: rec({ correct: 1, streak: 1, lastOk: true }),
  };
  const order = C.smartPick(qs, records, 6, now, () => 0);
  assert.equal(order[0], qs[1].id);
  assert.deepEqual(order.slice(1, 4).sort(), [qs[3].id, qs[4].id, qs[5].id].sort());
  assert.equal(order[4], qs[2].id);
  assert.equal(order[5], qs[0].id);
  assert.equal(C.smartPick(qs, records, 2, now, () => 0).length, 2);
});

test("决赛两轮的题池：必答 80 题，抢答 56 题", () => {
  assert.equal(C.roundPool(bank.questions, "must").length, 80);
  assert.equal(C.roundPool(bank.questions, "buzz").length, 56);
});

test("洗牌不丢题也不改原数组", () => {
  const src = [1, 2, 3, 4, 5];
  const out = C.shuffle(src, () => 0.3);
  assert.deepEqual(src, [1, 2, 3, 4, 5]);
  assert.deepEqual(out.slice().sort(), src);
});

test("繁体输入折叠后也能判对（注入对照表时）", () => {
  const q = byId.get("1-14");                       // 开场白
  C.setVariantPairs("");
  assert.equal(C.grade(q, ["開場白"]).ok, false);
  C.setVariantPairs("開开場场");
  assert.equal(C.grade(q, ["開場白"]).ok, true);
  C.setVariantPairs("");
});

test("随站的繁简对照表：用繁体作答也能判对，简体答案不受影响", () => {
  globalThis.QuizCore = C;
  delete require.cache[require.resolve("../t2s.js")];
  require("../t2s.js");
  try {
    assert.equal(C.grade(byId.get("1-14"), ["開場白"]).ok, true);
    assert.equal(C.grade(byId.get("1-13"), ["簡介", "開場白"]).ok, true);
    assert.equal(C.grade(byId.get("7-11"), ["檢索", "生成"]).ok, true);
    assert.equal(C.grade(byId.get("5-13"), ["靜態"]).ok, true);
    assert.equal(C.grade(byId.get("1-14"), ["简介"]).ok, false);
    // 题库里的每个标准答案，折叠后仍然只和自己匹配
    bank.questions.filter((q) => q.type === "blank").forEach((q) => {
      assert.equal(C.grade(q, q.blanks.map((g) => g[0])).ok, true, q.id);
    });
  } finally {
    C.setVariantPairs("");
    delete globalThis.QuizCore;
  }
});
