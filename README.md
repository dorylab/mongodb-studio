# MongoDB Studio

[English](README.md) · [简体中文](README.zh.md) · [日本語](README.ja.md) · [Español](README.es.md)

A read-only Dory workspace for MongoDB 7 / 8.

Use the Documents tab to filter typed BSON values, inspect nested fields, compare two documents or chart one page. Edit Extended JSON directly or move Find to Aggregations. Saved views and favorites are scoped to the connection. History stays in this session.

![MongoDB Studio](docs/workspace.png)

In Tree view, expand a field with Enter or Space. Select a value to copy its Extended JSON or filter by its nested path. Tree view uses `react-json-tree`. The read-only Monaco Editor JSON viewer supports folding and search with Ctrl/Cmd + F.

Reorder, disable and duplicate stages. Run to a stage to see independent input and output samples of up to ten documents each. Use Schema to sample up to 1,000 documents, then choose a type or value to open a filter. Explain defaults to `queryPlanner`. Request `executionStats` explicitly to execute the winning plan. Overview and Performance use `collStats` and `serverStatus` when permitted.

![Pipeline preview](docs/pipeline.png)

Only direct equality `$lookup` stages targeting an authorized collection in the same database are supported. Nested pipelines in joins, JavaScript and writes are blocked. Connect via URI (including Atlas SRV) or manual hosts with SCRAM and TLS. List all replica set members for non-SRV connections.

On supported hosts export the current page as CSV (visible columns), JSON or JSONL (full Extended JSON). The standalone preview uses local samples and simulated telemetry.

## Installation

Use a Dory build with remote API v2. In App Center install the matching `local.*.doryapp` from `dist/local` and approve the reviewed native driver. On Desktop, create and test a connection. On self-hosted Web, a platform administrator configures the source under Remote data sources and assigns it to an organization. Members select the assigned source.

This driver requires a host with standard record operations. The workspace and preview remain read-only. Work can insert, update or delete one document by ID with host approval and a database account authorized for the target. Restrict writes to the required collection. Inserts require a new ID. For updates and deletes, first call `query` and pass its `version`. If the document changed, inspect it again before requesting another write.

For browsing, grant read-only access at the database. Use TLS. Opt into private network access only for trusted deployments. Re-enter all settings when editing. Test cloud access in your own environment.

Select a resource and run either example in the corresponding editor with Ctrl/Cmd + Enter. The screenshot shows the sample preview.

### Work · Chart · Report · Knowledge

Work uses `findTable` for documents and `aggregateTable` for read-only pipelines. Both take `{database, collection, body}`. For totals use `$group` with a stable `$sort`. Omit sampling, limits and offsets for complete evidence. Knowledge uses `describeMetadata` with a qualified name such as `shop.orders`. Inferred fields come from samples, so a missing field cannot establish deletion.

Requires Dory 0.45.0 or later. For stable tables, Work rechecks the query and content version across pages. A manual refresh on an eligible read creates a new snapshot.

**Find**

```json
{ "filter": {}, "sort": { "_id": 1 }, "limit": 25 }
```

**Aggregate**

```json
[{ "$group": { "_id": null, "count": { "$sum": 1 } } }]
```

## Development

In `driver/src`, `defineDriver` reads capabilities from `dory.manifest.json` and manages the connection lifecycle and request validation. Implement database operations in the driver. Dory handles Work approvals and verification.

Node.js 24 and npm. `vendor/` pins App Kit and the driver protocol at 1.2.0. Studio retains its 1.0.0 UI and browser SDK for the Monaco editor and sidebar navigation. The npm override makes both SDKs share the same protocol. Build on the target OS and architecture. `npm run preview` uses fixtures. Stop it with Ctrl+C. `npm run package` prepares an unsigned catalog draft. The local build has its own app and driver IDs.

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
