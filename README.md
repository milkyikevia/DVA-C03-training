# DVA 修行場

AWS Certified Developer – Associate（DVA-C03）向けの、オリジナル問題で練習する静的Webアプリです。出題分野は公式の[試験ガイド](https://docs.aws.amazon.com/aws-certification/latest/developer-associate-03/developer-associate-03.html)に合わせています。

## コンテンツポリシー

- このリポジトリの問題は、すべて**独自に作成したもの**です。
- 正解の根拠は **AWS 公式ドキュメント**に置き、各問題の `references` にURLを記載します。
- 有料講座の教材やその言い換え、実際の認定試験の問題（記憶をもとにしたものを含む）は扱いません。
- 本アプリは AWS とは無関係の非公式な学習ツールです。
- 問題や解説の正確さ、試験の合格は保証しません。

## 使い方

`fetch` で JSON を読み込むため、ローカルでは簡易サーバー経由で開きます。

```bash
python3 -m http.server 8000 --bind 127.0.0.1
```

ブラウザで http://localhost:8000 を開きます。`--bind 127.0.0.1` を付けると、同じネットワークの他の端末からはアクセスできなくなります。

## GitHub Actions と公開

[.github/workflows/ci.yml](.github/workflows/ci.yml) で、次のことを自動で行います。

- プルリクエストと `main` へのプッシュのたびに、`validate.mjs` と `security.mjs` を実行する
- `main` へのプッシュでテストが通ったら、GitHub Pages に公開する。公開するのはアプリに必要なファイル（`index.html`・`app.js`・`style.css`・`version.json`・`questions/`）だけ

最初の 1 回だけ、リポジトリの Settings → Pages → Build and deployment の Source を **GitHub Actions** にしてください。

## バージョン

現在のバージョンは [version.json](version.json) にあり、画面の一番下にも表示されます。バージョンを上げたら `version.json` の `version` を更新してください（検証スクリプトで形式を確認します）。

## セキュリティの確認

公開する前に、次のスクリプトで CSP の設定、危険な書き方（`innerHTML`・`eval` など）、秘密情報、公開してはいけないファイルが入っていないかを確認します。

```bash
node scripts/security.mjs
```

## 問題の追加

1. 問題の `id` を「サービス名-3桁の連番」（例: `lambda-021`）で決める。連番はそのサービスの既存の最大値の次にする。
2. `questions/index.json` の `files` で、そのサービス名（プレフィックス）が登録されているファイルを探し、その末尾に追加する。
   - ファイルの分け方は **サービスのカテゴリー**（コンピューティング、データベース、CI/CD など）で、置き場所は ID のプレフィックスだけで決まる。
   - 試験の分野（開発・セキュリティなど）は各問題の `domain` で表し、ファイルの分け方には使わない。
   - 新しいサービスを扱うときは、ファイルを増やさず、近いカテゴリーの `prefixes` に追加する。どこにも合わない場合だけ新しいカテゴリーのファイルを作る。
3. 検証スクリプトを実行する。置き場所の誤りや ID の重複もここで検出される。

```bash
node scripts/validate.mjs
```

### 問題のフォーマット

```json
{
  "id": "dynamodb-001",
  "domain": "development",
  "services": ["DynamoDB"],
  "type": "single",
  "difficulty": 2,
  "question": "問題文",
  "choices": ["選択肢A", "選択肢B", "選択肢C", "選択肢D"],
  "answer": [1],
  "explanation": "解説",
  "references": ["https://docs.aws.amazon.com/..."]
}
```

| フィールド | 内容 |
| --- | --- |
| `id` | 一意なID（`サービス名-3桁の連番`） |
| `domain` | `development` / `security` / `deployment` / `troubleshooting` |
| `services` | 問題で扱う AWS のサービス名（1つ以上） |
| `type` | `single`（1つ選ぶ）/ `multi`（複数選ぶ。`answer` は2つ以上） |
| `difficulty` | 1〜3。戦闘力とボスへのダメージに影響します |
| `choices` | 選択肢（2〜6個、同じ文言は不可） |
| `answer` | 正解の選択肢の index（0始まり） |
| `references` | 公式ドキュメントのURL（`docs.aws.amazon.com`・`aws.amazon.com`・Kiro の `kiro.dev`）を1つ以上 |

### AI で問題を作るときのルール

AI に問題を作ってもらうときは、次の条件をプロンプトに含めます。

- 参考にした資料からは**技術的な事実・概念だけ**を使い、問題文・選択肢・シナリオは一から作る
- 資料の文章、例題、図、たとえ話、構成を再現・言い換えしない
- 正解の根拠となる AWS 公式ドキュメントの URL を `references` に入れる。根拠を示せない問題は作らない
- 出力は上記 JSON フォーマットのみ

生成後は、`references` のドキュメントで正解を確認してからコミットします。
