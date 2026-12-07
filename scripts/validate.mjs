// 問題データの検証: node scripts/validate.mjs
// エラーが 1 件でもあれば終了コード 1 で終わる（警告だけなら 0）。
// 確認すること:
//   1. 各問題の形式（必須項目、値の範囲、ID の形式と重複、置き場所のファイル、公式ドキュメントの URL）
//   2. 選択肢の長さで正解が推測できないか
//   3. version.json の version の形式
import { readJson, fail, finish } from "./lib.mjs";

// index.json が読めないと何も確認できないので、ここだけはその場で終了する
let index;
try {
  index = readJson("questions/index.json");
} catch (e) {
  fail(`questions/index.json を読めません: ${e.message}`);
}
if (!Array.isArray(index?.domains) || !Array.isArray(index?.files)) {
  fail("questions/index.json に domains と files の配列がありません");
}
// index.json の各項目の形。ここが崩れていると問題の確認ができないので、その場で終了する
//   domains: { id, name }（name は画面に分野名として出る）
//   files:   { file, prefixes: [...] }
const isText = (v) => typeof v === "string" && v !== "";
const badIndex = [
  ...index.domains.flatMap((d, i) => (isText(d?.id) && isText(d?.name) ? [] : [`domains[${i}] に id と name（文字列）が必要です`])),
  ...index.files.flatMap((f, i) =>
    isText(f?.file) && Array.isArray(f.prefixes) && f.prefixes.every(isText) ? [] : [`files[${i}] に file（文字列）と prefixes（文字列の配列）が必要です`]),
];
// 同じ分野が 2 回あると、開始画面に同じ分野の選択肢が 2 つ並んでしまう。
// 形の崩れた項目（null や id のないもの）は上で報告済みなので、ここでは正しい id だけを比べる
const ids = index.domains.filter((d) => isText(d?.id)).map((d) => d.id);
const domainIds = new Set(ids);
if (domainIds.size !== ids.length) {
  const dup = ids.filter((id, i) => ids.indexOf(id) !== i);
  badIndex.push(`domains の id が重複しています: ${[...new Set(dup)].join(", ")}`);
}
if (badIndex.length) fail(`questions/index.json の形が正しくありません\n` + badIndex.map((x) => "  - " + x).join("\n"));
const OFFICIAL = /^https:\/\/(docs\.aws\.amazon\.com|aws\.amazon\.com|kiro\.dev)\//;

const errors = [];
const seen = new Map();   // 問題 ID → 最初に見つかったファイル（重複の検出用）
const texts = new Map();  // 空白を除いた問題文 → 問題 ID（同じ問題文の検出用）
const comparable = [];    // 選択肢と正解の形式が正しい問題（2. の長さの確認で使う）
let total = 0;

// ID のプレフィックス（サービス名）ごとに、置くべきファイルは 1 つだけ
const prefixToFile = new Map();
for (const { file, prefixes } of index.files) {
  for (const p of prefixes) {
    if (prefixToFile.has(p)) errors.push(`index.json: プレフィックス "${p}" が ${prefixToFile.get(p)} と ${file} の両方にあります`);
    else prefixToFile.set(p, file);
  }
}
const ID_FORMAT = /^([a-z0-9]+)-(\d{3})$/; // 「サービス名-3桁の連番」。m[1] がプレフィックス

// ---------- 1. 各問題の形式 ----------
for (const { file } of index.files) {
  let list;
  try {
    list = readJson(`questions/${file}`);
  } catch (e) {
    errors.push(`${file}: 読み込み/JSONエラー: ${e.message}`);
    continue;
  }
  if (!Array.isArray(list)) { errors.push(`${file}: 配列ではありません`); continue; }
  total += list.length;

  list.forEach((q, n) => {
    // null や文字列が混ざっていても止まらず、エラーとして報告する
    if (!q || typeof q !== "object" || Array.isArray(q)) {
      errors.push(`${file}[${n}]: 問題がオブジェクト（{ ... }）ではありません`);
      return;
    }
    const at = `${file}[${n}] ${q.id ?? "(idなし)"}`;
    const err = (m) => errors.push(`${at}: ${m}`);

    // ID: 重複していないか、形式どおりか、プレフィックスに合ったファイルに置かれているか
    if (typeof q.id !== "string" || !q.id) {
      err("id がありません");
    } else {
      if (seen.has(q.id)) err(`id が ${seen.get(q.id)} と重複しています`);
      else seen.set(q.id, file);
      const m = q.id.match(ID_FORMAT);
      const expected = m && prefixToFile.get(m[1]);
      if (!m) err("id は「サービス名-3桁の連番」（例: lambda-012）にしてください");
      else if (!expected) err(`プレフィックス "${m[1]}" が index.json のどのファイルにも登録されていません`);
      else if (expected !== file) err(`プレフィックス "${m[1]}" の問題は ${expected} に置いてください`);
    }

    if (!domainIds.has(q.domain)) err(`domain "${q.domain}" は index.json にありません`);
    if (!Array.isArray(q.services) || q.services.length === 0) err("services が空です");
    else if (!q.services.every(isText)) err("services に文字列でないものか空の文字列があります");
    if (!["single", "multi"].includes(q.type)) err(`type "${q.type}" は不正です`);
    if (![1, 2, 3].includes(q.difficulty)) err("difficulty は 1〜3 にしてください");
    if (typeof q.question !== "string" || q.question.length < 10) err("question が短すぎます");
    if (typeof q.explanation !== "string" || q.explanation.length < 10) err("explanation が短すぎます");

    // 選択肢: 2〜6 個（アプリでは 1〜6 のキーで選ぶため）の、空でない別々の文字列
    let choicesOk = false;
    if (!Array.isArray(q.choices) || q.choices.length < 2 || q.choices.length > 6) {
      err("choices は 2〜6 個にしてください");
    } else if (q.choices.some((c) => typeof c !== "string" || !c)) {
      err("choices に文字列でないものか空の文字列があります");
    } else if (new Set(q.choices).size !== q.choices.length) {
      err("choices に同じ文言があります");
    } else {
      choicesOk = true;
    }

    // 正解: 選択肢の index（0 始まり）。single は 1 つ、multi は 2 つ以上
    const a = q.answer;
    let answerOk = false;
    if (!Array.isArray(a) || a.length === 0) {
      err("answer が空です");
    } else if (new Set(a).size !== a.length) {
      err("answer に重複があります");
    } else if (a.some((i) => !Number.isInteger(i) || i < 0 || i >= (q.choices?.length ?? 0))) {
      err("answer が choices の範囲外です");
    } else if (q.type === "single" && a.length !== 1) {
      err("single なのに answer が 1 つではありません");
    } else if (q.type === "multi" && a.length < 2) {
      err("multi なのに answer が 1 つです");
    } else {
      answerOk = true;
    }
    if (choicesOk && answerOk) comparable.push(q);

    if (!Array.isArray(q.references) || q.references.length === 0) err("references（公式ドキュメント）がありません");
    else q.references.forEach((u) => { if (!OFFICIAL.test(u)) err(`公式ドキュメント以外のURL: ${u}`); });

    if (typeof q.question === "string") {
      const key = q.question.replace(/\s/g, "");
      if (texts.has(key)) err(`問題文が ${texts.get(key)} と同じです`);
      else texts.set(key, q.id);
    }
  });
}

// ---------- 2. 選択肢の長さで正解が推測できないか ----------
// 全角は 2、半角は 1 として、画面での見た目の長さで比べる
const width = (s) => [...s].reduce((n, ch) => n + (ch.charCodeAt(0) > 255 ? 2 : 1), 0);
const MAX_SHARE = 0.35; // 4 択で偶然に起きる割合は約 25%
const warnings = [];
let singles = 0, longest = 0, shortest = 0;
// 形式に誤りのある問題は 1. でエラーにしているので、ここでは比べられる問題だけを見る
for (const q of comparable) {
  const L = q.choices.map(width);
  if (q.type === "single") {
    // 1 つ選ぶ問題: 正解が「ただ 1 つだけ最も長い（短い）」問題の割合を数える
    singles++;
    const a = L[q.answer[0]], max = Math.max(...L), min = Math.min(...L);
    if (a === max && L.filter((x) => x === max).length === 1) longest++;
    if (a === min && L.filter((x) => x === min).length === 1) shortest++;
  } else {
    // 複数選ぶ問題: 正解がすべて不正解より長いと、長いものを選ぶだけで正解できてしまう
    const others = L.filter((_, i) => !q.answer.includes(i));
    // others が空（全部が正解）の問題は比べる相手がないので除く
    if (others.length && Math.min(...q.answer.map((i) => L[i])) > Math.max(...others)) {
      warnings.push(`${q.id}: 正解の選択肢がすべて不正解より長く、長い順に選ぶと正解できます`);
    }
  }
}
const pct = (n) => (singles ? `${Math.round((n / singles) * 100)}%` : "-");
for (const [label, n] of [["長い", longest], ["短い", shortest]]) {
  if (singles && n / singles > MAX_SHARE) {
    errors.push(`正解がいちばん${label}選択肢の問題が ${pct(n)} あります（上限 ${MAX_SHARE * 100}%）`);
  }
}

// ---------- 3. バージョン表記（version.json）の確認 ----------
let version = "?";
try {
  const v = readJson("version.json");
  version = v.version;
  if (!/^\d+\.\d+\.\d+$/.test(v.version ?? "")) errors.push(`version.json: version "${v.version}" は「1.2.3」の形式にしてください`);
} catch (e) {
  errors.push(`version.json を読めません: ${e.message}`);
}

// ---------- 結果の出力 ----------
finish(errors, warnings, `OK: v${version} / ${index.files.length} ファイル / ${total} 問（正解が最長 ${pct(longest)}・最短 ${pct(shortest)}）`);
