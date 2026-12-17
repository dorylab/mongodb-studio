# MongoDB Studio

[English](README.md) · [简体中文](README.zh.md) · [日本語](README.ja.md) · [Español](README.es.md)

Dory の読み取り専用ワークスペース。対象バージョンは MongoDB 7 / 8。

コレクション、サンプルから推定した型、インデックスを確認し、Find と集計を実行できます。Atlas SRV を含む URI または手動設定で SCRAM と TLS を利用できます。非 SRV の場合はレプリカセットの全ホストを登録します。BSON には拡張 JSON を使います。JavaScript、別コレクションとの結合、書き込みは禁止です。

![MongoDB Studio](docs/workspace.png)

## インストール

リモート API v2 対応の Dory で、App Center から対象環境の `dist/local` 内の `local.*.doryapp` を選び、ドライバーを確認して許可します。Desktop では接続を作成してテストします。セルフホスト Web では管理者がリモートデータソースを組織に割り当て、メンバーが選択します。

データベースで読み取り専用権限と TLS を設定します。信頼できる環境でのみ内部ネットワークを許可します。編集時は設定の再入力が必要です。クラウド接続は利用環境で確認してください。

対象を選び、対応するエディターで Ctrl/Cmd + Enter を押すと実行できます。画像はサンプルです。

**Find**

```json
{ "filter": {}, "sort": { "_id": 1 }, "limit": 25 }
```

**Aggregate**

```json
[{ "$group": { "_id": null, "count": { "$sum": 1 } } }]
```

## 開発

Node.js 24 と npm を使用します。`vendor/` は対応する先行版の Dory 依存関係です。対象環境でビルドします。`npm run preview` はサンプルを使います。Ctrl+C で終了します。`npm run package` は未署名のカタログ案を作ります。ローカル版は別のアプリ ID とドライバー ID を使います。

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
