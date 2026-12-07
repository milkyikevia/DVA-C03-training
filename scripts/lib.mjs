// validate.mjs と security.mjs で共通に使う処理
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// リポジトリのいちばん上のフォルダ。どこから実行しても同じ場所を指す
export const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// root からの相対パスでファイルを読む
export const readText = (file) => readFileSync(join(root, file), "utf8");
export const readJson = (file) => JSON.parse(readText(file));

// 続けても意味がないエラー（必要なファイルがないなど）のときに、その場で終了する
export function fail(message) {
  console.error(`NG: ${message}`);
  process.exit(1);
}

// 結果を出して終わる。エラーがあれば終了コード 1、警告だけなら 0
//   okMessage: エラーがなかったときに出す 1 行
export function finish(errors, warnings, okMessage) {
  const list = (title, items, log) => items.length && log(`${title}\n` + items.map((x) => "  - " + x).join("\n"));
  list(`NG: ${errors.length} 件の問題があります`, errors, console.error);
  list("注意:", warnings, console.warn);
  if (errors.length) process.exit(1);
  console.log(okMessage);
}
