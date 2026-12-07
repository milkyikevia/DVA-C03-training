// セキュリティの確認: node scripts/security.mjs
// 公開するファイルに、よくある脆弱性や公開してはいけないものが入っていないかを確認する。
// エラーが 1 件でもあれば終了コード 1 で終わる（警告だけなら 0）。
// 確認すること:
//   1. index.html の CSP（読み込める場所の制限）と referrer の設定
//   2. HTML に外部のスクリプト・インラインのスクリプトやスタイル・イベント属性がないか
//   3. JS に HTML を文字列として組み立てる処理や eval がないか、新しいタブのリンクに noopener があるか
//   4. 公開するファイルにアクセスキーやトークンなどの秘密情報がないか
//   5. 非公開の資料や OS のゴミファイルが公開対象に入っていないか
//   6. 外部ライブラリ（package.json）を使っていないか
import { readFileSync, existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { root, readText as read, fail, finish } from "./lib.mjs";

const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const errors = [];
const warnings = [];

// 行番号付きでパターンに一致した場所を探す（1 行ごとに見る。秘密情報など 1 行に収まるもの用）
function findLines(text, pattern) {
  return text.split("\n").flatMap((line, i) => (pattern.test(line) ? [{ no: i + 1, line: line.trim() }] : []));
}

// 正規表現の元のフラグ（i など）を残したまま、g を付けた正規表現を作る
const withGlobal = (re) => new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");

// 文字の位置から行番号（1 始まり）を求める
const lineAt = (text, index) => text.slice(0, index).split("\n").length;

// ファイル全体で一致した場所を探す。整形ツールで複数行に分かれたタグも見つけられる
// 返す line は一致した部分の 1 行目
function findMatches(text, pattern) {
  return [...text.matchAll(withGlobal(pattern))].map((m) => ({ no: lineAt(text, m.index), line: m[0].split("\n")[0].trim() }));
}

// 文字の位置と行番号を変えずに、一部を空白に置き換える（改行は残す）
const blank = (str) => str.replace(/[^\n]/g, " ");

// JS のコメント・文字列・テンプレート文字列の本文を空白にする（文字の位置と改行はそのまま）。
// 中に書かれた { } や ' を括弧・引用符として数えないようにするため。
// テンプレート文字列の ${ ... } の中はコードなので残す。正規表現リテラルは扱わない簡単な仕組み
function maskJs(text) {
  const out = text.split("");
  const hide = (i) => { if (text[i] !== "\n") out[i] = " "; };
  const exprDepth = []; // 開いている ${ ... } ごとの、中の { の深さ
  let inTemplate = false;
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    const n = text[i + 1];
    if (inTemplate) {
      if (c === "\\") { hide(i); hide(i + 1); i += 2; continue; }
      if (c === "`") { inTemplate = false; i++; continue; }
      if (c === "$" && n === "{") { exprDepth.push(0); inTemplate = false; i += 2; continue; }
      hide(i); i++; continue;
    }
    if (c === "/" && n === "/") { while (i < text.length && text[i] !== "\n") hide(i++); continue; }
    if (c === "/" && n === "*") {
      const end = text.indexOf("*/", i + 2);
      const stop = end < 0 ? text.length : end + 2;
      while (i < stop) hide(i++);
      continue;
    }
    if (c === '"' || c === "'") {
      i++;
      while (i < text.length && text[i] !== c && text[i] !== "\n") {
        if (text[i] === "\\") hide(i++);
        hide(i++);
      }
      i++;
      continue;
    }
    if (c === "`") { inTemplate = true; i++; continue; }
    if (exprDepth.length) {
      const top = exprDepth.length - 1;
      if (c === "{") exprDepth[top]++;
      else if (c === "}") {
        if (exprDepth[top] === 0) { exprDepth.pop(); inTemplate = true; i++; continue; } // ${ ... } の終わり
        exprDepth[top]--;
      }
    }
    i++;
  }
  return out.join("");
}

// HTML のコメント <!-- ... --> を空白にする。コメントの中の例をエラーにしないため
const maskComments = (html) => html.replace(/<!--[\s\S]*?-->/g, blank);

// JS のオブジェクト { ... } の範囲を返す。テンプレート文字列の ${ ... } も括弧として数えるので、
// 中に ${ } があっても外側のオブジェクト全体を取り出せる。文字列やコメントの中の括弧は数えない
//   code: maskJs(text) の結果（括弧を数えるのはこちら。返すのは元の text の同じ範囲）。
//         一致のたびにファイル全体を解析し直さないよう、呼び出し側で 1 回だけ作って渡す
function enclosingObject(text, index, code) {
  let depth = 0;
  let start = index;
  for (; start >= 0; start--) {
    if (code[start] === "}") depth++;
    else if (code[start] === "{") {
      if (depth === 0 && code[start - 1] !== "$") break;
      if (depth > 0) depth--;
    }
  }
  if (start < 0) return text;
  depth = 0;
  for (let end = start; end < code.length; end++) {
    if (code[end] === "{") depth++;
    else if (code[end] === "}" && --depth === 0) return text.slice(start, end + 1);
  }
  return text.slice(start);
}

// HTML のタグ < ... > の範囲を返す
function enclosingTag(text, index) {
  const start = text.lastIndexOf("<", index);
  const end = text.indexOf(">", index);
  return text.slice(start < 0 ? 0 : start, end < 0 ? text.length : end + 1);
}

// 新しいタブで開くリンク（target が _blank）のうち、rel に noopener がないものの行番号を返す。
// target と rel が別の行に書かれていても判定できるよう、行ではなく要素の範囲で調べる
function missingNoopener(text, target, rel, enclosing) {
  return [...text.matchAll(withGlobal(target))]
    .filter((m) => !rel.test(enclosing(text, m.index)))
    .map((m) => lineAt(text, m.index));
}

// ---------- 公開対象のファイル ----------
// git で管理しているファイルと、まだ追加していないが .gitignore で除外されていないファイル。
// GitHub Pages ではこれらがそのまま公開される
let files;
try {
  // -z: 日本語などのファイル名をエスケープせず、そのまま NUL 文字区切りで受け取る
  files = git("ls-files", "-z", "--cached", "--others", "--exclude-standard")
    .split("\0")
    .filter((f) => f && existsSync(join(root, f)));
} catch {
  fail("git のファイル一覧を取得できません（git リポジトリの中で実行してください）");
}
const htmlFiles = files.filter((f) => f.endsWith(".html"));
const jsFiles = files.filter((f) => /\.m?js$/.test(f) && !f.startsWith("scripts/")); // ブラウザで動く JS だけ

// ---------- 1. CSP と referrer ----------
if (!existsSync(join(root, "index.html"))) {
  fail("index.html がありません");
}
// コメントアウトした古い meta タグを、本物の設定と取り違えないようにする
const html = maskComments(read("index.html"));
// 属性の順番が変わっても見つけられるよう、CSP の meta タグを探してから content を取り出す
const cspTag = html.match(/<meta\b[^>]*http-equiv=["']Content-Security-Policy["'][^>]*>/i)?.[0];
const csp = cspTag?.match(/\bcontent=(["'])(.*?)\1/i)?.[2]; // 開いた引用符と同じもので閉じるまで
if (!csp) {
  errors.push("index.html: Content-Security-Policy の meta タグがありません");
} else {
  // ディレクティブ名 → 値 の Map にする（例: "script-src" → "'self'"）
  const directives = new Map(csp.split(";").map((d) => d.trim().split(/\s+/)).filter((d) => d[0]).map(([k, ...v]) => [k, v.join(" ")]));
  const required = { "default-src": "'none'", "script-src": "'self'", "base-uri": "'none'", "form-action": "'none'" };
  for (const [name, value] of Object.entries(required)) {
    if (directives.get(name) !== value) errors.push(`CSP: ${name} は ${value} にしてください（今は ${directives.get(name) ?? "なし"}）`);
  }
  if (/'unsafe-inline'|'unsafe-eval'|\*|data:|http:/.test(csp)) {
    errors.push("CSP: 'unsafe-inline'・'unsafe-eval'・*・data:・http: は使わないでください");
  }
  if (/https:/.test(csp)) warnings.push("CSP: 外部のサイト（https:）を許可しています。本当に必要か確認してください");
}
if (!/<meta\s+name="referrer"\s+content="no-referrer"/i.test(html)) {
  warnings.push('index.html: <meta name="referrer" content="no-referrer"> がありません（リンク先にページの URL が送られます）');
}

// ---------- 2. HTML ----------
for (const file of htmlFiles) {
  const text = maskComments(read(file));
  const checks = [
    [/<script\b[^>]*\bsrc=["']?(https?:)?\/\//i, "外部のスクリプトを読み込んでいます"],
    [/<link\b[^>]*\bhref=["']?(https?:)?\/\//i, "外部のスタイルなどを読み込んでいます"],
    [/<script\b(?![^>]*\bsrc=)[^>]*>/i, "インラインのスクリプトがあります（CSP で動きません）"],
    // タグの中だけを見る（本文に「 online =」のような文字があっても誤検出しないように）
    [/<[a-z][^>]*\son[a-z]+\s*=/i, "onclick などのイベント属性があります（CSP で動きません）"],
    [/<[a-z][^>]*\sstyle\s*=/i, "style 属性があります（CSP で効きません）"],
    [/href\s*=\s*["']?\s*javascript:/i, "javascript: のリンクがあります"],
  ];
  for (const [pattern, message] of checks) {
    for (const { no, line } of findMatches(text, pattern)) errors.push(`${file}:${no}: ${message}: ${line}`);
  }
  // 新しいタブで開くリンクは、同じタグに rel="noopener ..." が必要
  for (const no of missingNoopener(text, /target\s*=\s*["']_blank["']/i, /rel\s*=\s*["'][^"']*noopener/i, enclosingTag)) {
    errors.push(`${file}:${no}: target="_blank" のリンクに rel="noopener noreferrer" がありません`);
  }
}

// ---------- 3. ブラウザで動く JS ----------
for (const file of jsFiles) {
  const text = read(file);
  const checks = [
    [/\.(innerHTML|outerHTML)\s*=|insertAdjacentHTML\s*\(|\binnerHTML\s*:/, "HTML を文字列で組み立てています（textContent を使ってください）"],
    [/\beval\s*\(|\bnew\s+Function\s*\(/, "eval / new Function を使っています"],
    [/document\.write\s*\(/, "document.write を使っています"],
    [/\bset(Timeout|Interval)\s*\(\s*["'`]/, "setTimeout / setInterval に文字列を渡しています"],
    [/["'`]http:\/\//, "http:// の URL があります（https:// にしてください）"],
  ];
  for (const [pattern, message] of checks) {
    for (const { no, line } of findLines(text, pattern)) errors.push(`${file}:${no}: ${message}: ${line}`);
  }
  // 新しいタブで開くリンクは、同じオブジェクトに rel: "noopener ..." が必要
  const code = maskJs(text);
  const objectAt = (t, i) => enclosingObject(t, i, code);
  for (const no of missingNoopener(text, /target\s*:\s*["']_blank["']/, /rel\s*:\s*["'][^"']*noopener/, objectAt)) {
    errors.push(`${file}:${no}: target "_blank" のリンクに rel: "noopener noreferrer" がありません`);
  }
}

// ---------- 4. 秘密情報 ----------
const SECRETS = [
  [/AKIA[0-9A-Z]{16}/, "AWS のアクセスキー ID"],
  [/aws_secret_access_key\s*[=:]/i, "AWS のシークレットアクセスキー"],
  [/gh[pousr]_[A-Za-z0-9]{36,}/, "GitHub のトークン"],
  [/xox[baprs]-[A-Za-z0-9-]{10,}/, "Slack のトークン"],
  // 単語の途中（task-definition-... など）に一致しないよう、直前が英数字でないことを条件にする
  [/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{20,}/, "API キー（sk-）"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "秘密鍵"],
];
// 拡張子に関係なく、テキストのファイルはすべて見る（NUL 文字を含むものは画像などのバイナリとして飛ばす）
const MAX_SCAN = 5_000_000; // これより大きいファイルは読み込まず、警告だけ出す
for (const file of files) {
  if (statSync(join(root, file)).size > MAX_SCAN) {
    warnings.push(`${file}: 5MB を超えるため秘密情報を確認していません。中身を確認してください`);
    continue;
  }
  const buf = readFileSync(join(root, file));
  if (buf.includes(0)) continue;
  const text = buf.toString("utf8");
  for (const [pattern, name] of SECRETS) {
    for (const { no } of findLines(text, pattern)) errors.push(`${file}:${no}: ${name}らしき文字列があります`);
  }
}

// ---------- 5. 公開してはいけないファイル ----------
const FORBIDDEN = [
  [/^data\//, "非公開の資料（data/）"],
  [/\.(pdf|pptx|key)$/i, "資料のファイル"],
  [/(^|\/)\.env(\.|$)/, "環境変数のファイル（.env）"],
  [/\.(pem|p12|pfx)$/i, "鍵や証明書のファイル"],
  [/(^|\/)\.DS_Store$/, "macOS のファイル（.DS_Store）"],
];
for (const file of files) {
  for (const [pattern, name] of FORBIDDEN) {
    if (pattern.test(file)) errors.push(`${file}: ${name}が公開対象に入っています（.gitignore に追加してください）`);
  }
}
// data/ があるなら、git に除外されているかを git 自身に確かめる（.gitignore の書き方の違いに左右されない）
if (existsSync(join(root, "data"))) {
  try {
    git("check-ignore", "-q", "data/");
  } catch {
    errors.push("data/ が .gitignore で除外されていません");
  }
}

// ---------- 6. 外部ライブラリ ----------
// このアプリはライブラリを使わない方針。入れた場合は脆弱性の確認（npm audit）が必要になる
if (existsSync(join(root, "package.json"))) {
  warnings.push("package.json があります。ライブラリを入れた場合は npm audit で脆弱性を確認してください");
}

// ---------- 結果の出力 ----------
finish(errors, warnings, `OK: ${files.length} ファイルを確認（HTML ${htmlFiles.length}・JS ${jsFiles.length}）`);
