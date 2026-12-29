# MongoDB Studio

[English](README.md) · [简体中文](README.zh.md) · [日本語](README.ja.md) · [Español](README.es.md)

Dory 只读工作台，适用于 MongoDB 7 / 8。

在「文档」页按 BSON 类型筛选、检查嵌套字段、比较两条文档，或用当前页绘图。可以直接编辑扩展 JSON，也可以把 Find 转成聚合管道。保存的视图和收藏按连接隔离，历史仅保留在当前会话。

![MongoDB Studio](docs/workspace.png)

在「树形」视图按回车或空格展开字段，点击值可复制扩展 JSON 或按嵌套路径筛选。树形浏览使用 `react-json-tree`，只读 JSON 查看器使用 Monaco Editor，支持折叠和 Ctrl/Cmd + F 查找。

在「聚合」页拖动、禁用或复制阶段。「执行至此」分别运行阶段的输入和输出，各展示最多 10 条样本。「字段结构」可按筛选条件抽取最多 1,000 条文档，点击类型或值回到文档筛选。Explain 默认只请求 `queryPlanner`，手动选择 `executionStats` 才完整执行选中的计划。概览与性能面板分别需要 `collStats` 与 `serverStatus` 权限。

![分步调试管道](docs/pipeline.png)

仅支持同库、已授权集合之间的简单等值 `$lookup`，禁用关联子管道、JavaScript 和写入。可使用连接串（含 Atlas SRV），或手动配置主机、SCRAM 和 TLS。非 SRV 副本集请列全成员主机名。

宿主允许时，可导出当前页 CSV（仅可见列）、JSON 或 JSONL（完整扩展 JSON）。独立预览使用本地合成数据和模拟的执行计划及性能指标。

## 安装

使用支持远程数据源 API v2 的 Dory。在应用中心从本地文件安装 `dist/local` 中对应平台的 `local.*.doryapp`，审核后允许原生驱动。Desktop 用户可直接新建并测试连接。自托管 Web 由平台管理员在“远程数据源”中配置并分配给组织，成员创建连接时选择已授权的数据源。

此驱动需要支持通用记录读写协议的宿主。插件界面和预览仍然只读。Work 获得宿主批准且数据库账号有相应权限后，可以按 ID 新增、更新或删除单条文档。请仅授权需要写入的集合。新增必须使用新 ID。更新和删除前先用 `query` 读取文档并传入返回的 `version`。如文档已变更，重新核对后再申请写入。

仅浏览时请在数据库端限制为只读权限，启用 TLS。仅对可信部署开启内网访问。编辑时需要重新填写配置。云端连通性请在目标环境验证。

选择资源后，在相应编辑器中按 Ctrl/Cmd + Enter 运行下面的示例。截图来自样例数据预览。

### Work · Chart · Report · Knowledge

Work 使用 `findTable` 读取文档，使用 `aggregateTable` 执行只读管道，两者均接收 `{database, collection, body}`。汇总优先使用 `$group` 和稳定的 `$sort`。全量分析请勿采样、限行或跳行。Knowledge 调用 `describeMetadata` 时传入 `shop.orders` 这样的完整名称。字段来自抽样，缺失不能证明删除。

需要 Dory 0.45.0 或更高版本。跨页读取时 Work 会重新核对查询和内容版本。对可重跑的结果手动刷新会生成新快照。

**Find**

```json
{ "filter": {}, "sort": { "_id": 1 }, "limit": 25 }
```

**Aggregate**

```json
[{ "$group": { "_id": null, "count": { "$sum": 1 } } }]
```

## 开发

`driver/src` 中的 `defineDriver` 从 `dory.manifest.json` 读取能力声明，统一管理连接生命周期和请求校验。驱动负责数据库操作，Work 审批与回读验证由宿主处理。

使用 Node.js 24 和 npm。`vendor/` 固定 App Kit 和驱动协议为 1.2.0。Studio 保留了支持 Monaco 编辑器和侧栏导航的 1.0.0 界面库与浏览器 SDK，通过 npm overrides 共用 1.2.0 协议。请在目标系统和架构上构建。`npm run preview` 使用样例数据，按 Ctrl+C 退出。`npm run package` 生成未签名的目录草稿。本地安装包使用独立的应用和驱动 ID。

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
