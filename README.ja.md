# MongoDB Studio

[English](README.md) · [简体中文](README.zh.md) · [日本語](README.ja.md) · [Español](README.es.md)

Dory の読み取り専用ワークスペース。対象バージョンは MongoDB 7 / 8。

ドキュメント画面で BSON 型による絞り込み、ネストしたフィールドの確認、2 件の比較、ページ単位のグラフ化ができます。拡張 JSON を編集したり、Find を集計パイプラインに変換したりできます。ビューとお気に入りは接続ごとに保存され、履歴は現在のセッション内だけで利用できます。

![MongoDB Studio](docs/workspace.png)

「ツリー」では Enter またはスペースでフィールドを展開し、値を選択して拡張 JSON をコピーしたり、ネストされたパスで絞り込んだりできます。ツリーには `react-json-tree` を使用します。Monaco Editor の読み取り専用 JSON ビューでは折りたたみと Ctrl/Cmd + F での検索が可能です。

ステージを移動、無効化、複製できます。選択したステージまで実行すると、入力と出力を個別に最大 10 件ずつ取得します。スキーマは最大 1,000 件を分析し、型や値から絞り込めます。Explain は既定で `queryPlanner` を使用し、明示的に `executionStats` を選ぶとプランを実行します。概要と性能の表示にはそれぞれ `collStats` と `serverStatus` の権限が必要です。

![ステージのプレビュー](docs/pipeline.png)

同じデータベース内で許可済みコレクションへの等価結合 `$lookup` のみ対応します。結合サブパイプライン、JavaScript、書き込みは禁止です。Atlas SRV を含む URI または手動設定で SCRAM と TLS を利用できます。非 SRV の場合はレプリカセットの全ホストを登録します。

対応ホストでは現在のページを CSV（表示列）、JSON または JSONL（拡張 JSON）で保存できます。プレビューはローカルのサンプルと模擬統計を使用します。

## インストール

リモート API v2 対応の Dory で、App Center から対象環境の `dist/local` 内の `local.*.doryapp` を選び、ドライバーを確認して許可します。Desktop では接続を作成してテストします。セルフホスト Web では管理者がリモートデータソースを組織に割り当て、メンバーが選択します。

標準のレコード操作に対応したホストが必要です。画面とプレビューは引き続き読み取り専用です。ホストの承認とデータベース権限がある場合、Work は ID を指定して文書を 1 件ずつ追加、更新、削除できます。書き込み権限は必要なコレクションに限定してください。追加には新しい ID を使います。更新と削除には `query` で読み取った `version` を渡します。変更があった場合は文書を確認してから再度書き込みを申請してください。

閲覧のみの場合はデータベースで読み取り専用権限と TLS を設定します。信頼できる環境でのみ内部ネットワークを許可します。編集時は設定の再入力が必要です。クラウド接続は利用環境で確認してください。

対象を選び、対応するエディターで Ctrl/Cmd + Enter を押すと実行できます。画像はサンプルです。

### Work · Chart · Report · Knowledge

Work では `findTable` で文書を取得し、`aggregateTable` で読み取り専用パイプラインを実行します。どちらも `{database, collection, body}` を受け取ります。集計には `$group` と安定した `$sort` を使います。全件取得には標本化、件数制限、スキップを使用しないでください。Knowledge の `describeMetadata` には `shop.orders` のような完全名を渡します。標本にない項目は削除されたと判断できません。

Dory 0.45.0 以降が必要です。Work は各ページのクエリと内容のバージョンを検証します。再実行可能な結果を手動で更新すると新しいスナップショットが作成されます。

**Find**

```json
{ "filter": {}, "sort": { "_id": 1 }, "limit": 25 }
```

**Aggregate**

```json
[{ "$group": { "_id": null, "count": { "$sum": 1 } } }]
```

## 開発

`driver/src` の `defineDriver` は `dory.manifest.json` から機能の宣言を読み込み、接続の管理とリクエストの検証を行います。ドライバーにはデータベース操作を実装し、Work での承認と再読み込みによる検証はホストに任せます。

Node.js 24 と npm を使用します。`vendor/` で App Kit とドライバープロトコルを 1.2.0 に固定しています。Monaco エディターとサイドバーナビゲーションに対応するため、UI とブラウザー SDK は 1.0.0 を維持し、npm overrides でプロトコルを 1.2.0 に統一します。対象環境でビルドします。`npm run preview` はサンプルを使います。Ctrl+C で終了します。`npm run package` は未署名のカタログ案を作ります。ローカル版は別のアプリ ID とドライバー ID を使います。

```sh
npm ci
npm ci --prefix driver --ignore-scripts
npm run typecheck
npm run lint
npm run format:check
npm test
npm run check
npx playwright install chromium
npm run test:e2e
npm run build
npm run package:local
```
