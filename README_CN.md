# ADP Node.js SDK

[English](README.md) · **简体中文**

## 什么是 ADP SDK？
来也 ADP SDK（Software Development Kit）是来也科技面向开发者提供的智能文档处理开发工具包，帮助企业将 ADP 的文档理解、信息抽取与人机协同能力快速集成到现有业务系统和智能体应用中。

ADP SDK 提供 Python、Java、Node.js 等多语言后端开发工具包，以及开箱即用的前端组件，覆盖文件上传、文档解析、信息抽取、文档分类、应用管理与人机协同等核心能力。通过简洁统一的接口，开发者可以直接调用 ADP 平台上已配置的抽取应用，也可以在代码中自定义抽取字段，灵活满足不同业务场景的文档处理需求。

面对不同规模的文档处理任务，ADP SDK 支持同步调用与异步任务处理，方便企业根据业务需求灵活安排处理流程。配合抽取与解析组件、人机协同组件，开发者可以将文档预览、原文定位、结果展示与人工复核等交互能力直接嵌入现有业务系统，让业务人员在熟悉的操作界面中完成文档核对与审核。

从单一的文档识别接口调用，到完整的智能文档处理功能集成，ADP SDK 帮助企业减少重复开发，降低系统集成成本，加速智能文档处理能力在各类业务场景中的落地。

[安装](#环境与安装) · [常见调用](#常见调用) · [方法清单](#公开方法清单) · [前端组件接入](#前端组件接入)

## 环境与安装

需要 Node.js 22 或以上版本。将示例保存为 `.mjs`，或在 `package.json` 中设置 `"type": "module"`。SDK 自带 TypeScript 类型声明。

```bash
npm install @laiye-adp/sdk
```

## 配置 API Key 与区域

API Key 保存在业务服务端。可从[中国区](https://adp.laiye.com?from=getkey)或[全球区](https://adp-global.laiye.com?from=getkey)获取；Key 与服务区域需要匹配。

```powershell
# Windows PowerShell，当前终端会话
$env:ADP_API_KEY = "你的 API Key"
```

```bash
# macOS / Linux，当前终端会话
export ADP_API_KEY='你的 API Key'
```

```js
import { AdpClient } from '@laiye-adp/sdk';

const client = new AdpClient({ region: 'cn' });
// 全球区使用该区域的 Key：
// const client = new AdpClient({ region: 'global', language: 'en' });
```

| 构造参数 | 默认值与用途 |
| --- | --- |
| `apiKey` | 默认读取 `process.env.ADP_API_KEY`；显式传入时优先使用该值 |
| `region` | `cn`；支持 `cn`、`global`，选择对应的官方域名 |
| `baseURL` | 默认使用区域域名；可指定受信任的 HTTPS 服务源，或本地回环 HTTP 源，如 `http://127.0.0.1:8000` |
| `tenant` | `laiye` |
| `language` | `zh`，作为 `Accept-Language` 发送；全球区可显式传入 `en` |
| `timeoutMs` | `60000`，每个 HTTP 请求的超时毫秒数；不代表异步任务的执行期限 |
| `fetchImpl` | `globalThis.fetch`；用于注入兼容的传输实现或测试替身 |

## 文件与参数约定

方法保留 OpenAPI 的 JSON 字段名，不自动把蛇形字段改为驼峰。SDK 每次提交一个接口请求，不内置多文件队列或批量并发调度。

```js
import { fileFromPath } from '@laiye-adp/sdk';

const file = await fileFromPath('./invoice.jpg');
// { file_name: 'invoice.jpg', file_base64: '...' }
```

`fileFromPath(path)` 读取服务端本地文件并返回 Base64 和文件名。普通解析、按应用抽取等接口可传 `file_url`，或传 `file_base64`、`file_name`。`extractDirect` 使用独立结构 `file: { url }` 或 `file: { base64 }`，不能直接把 `fileFromPath` 的返回值作为它的整个请求体。

所有接口方法最后都可接受 `{ signal }`，传入 `AbortSignal` 取消当前 HTTP 请求。GET 方法第一个参数为查询对象，POST 方法第一个参数为请求体；任务查询方法第一个参数为原任务 ID。

## 常见调用

### 独立上传文件

```js
const uploaded = await client.files.upload({
  chunk: './invoice.pdf',
});
console.log(uploaded.data?.id, uploaded.data?.download_url);
```

`chunk` 接受本地文件路径或 `Blob`。路径和 `File` 默认使用原文件名，也可用 `fileName` 指定提交的文件名。MIME 类型优先使用 `contentType`，其次使用 `Blob` 的类型，否则按文件扩展名识别，未知格式使用 `application/octet-stream`。上传还支持可选的 `application_id`（工作流应用 ID）和 `sharing_scope`（`user` 或 `application`）。返回的 `data.download_url` 可继续用作支持文件 URL 的接口输入。[文件上传 OpenAPI](https://adp-doc.laiye.com/api-reference/adp-api/workflow-files/upload-doc-flow-file)

### 查询和提交人机协同审核

`reviewId` 为异步抽取响应的 `data.metadata.collaboration_task_id`。任务状态为 `2` 时，提交本次确认或修正的字段。提交成功会完成审核，之后可重新查询任务并读取 `data.output_result`。[人机协同 OpenAPI](https://adp-doc.laiye.com/api-reference/collaboration)

```js
const task = await client.collaboration.getTask(reviewId);
if (task.data.task_state === 2) {
  await client.collaboration.submitResult({
    file_task_id: reviewId,
    collaboration_result: [{
      field_name: 'invoice_number',
      field_type: 'string',
      field_values: ['INV-002'],
    }],
  });
}
```

### 应用管理

```js
const apps = await client.applications.list({ ai_function: 1425, limit: 20, offset: 0 });
console.log(apps.data);

const created = await client.applications.create({
  app_name: '采购订单高速抽取',
  ai_function: 1425,
  extract_fields: [
    { field_key: 'order_no', field_name: '订单号', field_type: 'string', field_prompt: '提取采购订单编号' },
  ],
});
console.log(created);

// 使用实际应用 ID：
// await client.applications.getConfig({ app_id: 'YOUR_APP_ID' });
// await client.applications.update({ app_id: 'YOUR_APP_ID', app_name: '新的应用名称' });
// await client.applications.delete({ app_id: 'YOUR_APP_ID' });
```

### 文档解析

```js
const parsed = await client.documents.parse({
  app_id: 'ootb_k7m2x9p4v1n8w3q6r5t0y2b4',
  ...await fileFromPath('./report.pdf'),
  model_params: {
    recognize_config: { recognize_mode: 'standard', enable_highlight: 1 },
  },
});
console.log(parsed.data);
```

解析用于获取全文、页级 Markdown 和文档结构。按需传入当前 OpenAPI 支持的解析配置；具体模式和文件限制见[接口文档](https://adp-doc.laiye.com/api-reference/adp-api/document-parsing/recognize-document)。

### 高速应用抽取与自定义字段抽取

选择预制高速应用或已创建的高速应用，直接调用 `extract`：

```js
const extracted = await client.documents.extract({
  app_id: 'ootb_r3s6t9u2v5w8x1y4z7a0b3c6d9e2',
  ...await fileFromPath('./invoice.jpg'),
  enable_highlight: true,
});
console.log(extracted.data?.extraction_result);
```

预制应用 ID 按账号区域和可用能力选择。上例为海外发票高速版。高速抽取独立执行，不需要先提交解析任务。

特殊字段可使用 `extractDirect`，无需创建应用或传应用 ID：

```js
const input = await fileFromPath('./contract.pdf');
const direct = await client.documents.extractDirect({
  file: { base64: input.file_base64 },
  fields: [
    { name: '合同编号', prompt: '保留原文中的编号格式' },
    { name: '合同金额' },
  ],
});
console.log(direct.data?.extraction_result);
```

`fields` 为必填数组，每项必填 `name`，`prompt` 可选。当前公开契约允许 1～20 个字段。URL 输入改为 `file: { url: 'https://files.example.com/contract.pdf' }`。不要把本地路径写入 `url`。

### 异步提交与续查

`submit*` 只提交一次；后续使用原 ID 查询，SDK 不自动轮询或重新提交。

```js
const submitted = await client.documents.submitExtract({
  app_id: 'YOUR_HIGH_SPEED_APP_ID',
  ...await fileFromPath('./invoice.jpg'),
  enable_highlight: true,
});
const taskId = submitted.data?.task_id;
if (typeof taskId !== 'string' || !taskId) throw new Error('未取得任务 ID');

// 将 taskId 与当前用户、原文件的关联保存在业务系统中。
const current = await client.documents.getExtract(taskId);
console.log(current.data?.status, current.data?.usage);
```

查询尚未完成时，按对应接口的状态定义进行有总时限的退避轮询。解析对应 `submitParse` / `getParse`，分类和路由抽取也有独立的提交、查询方法。`extractDirect` 当前只有同步方法。

### 积分用量与错误

响应保留 OpenAPI 的 `code`、`message`、`data` 等字段。

```js
console.log(extracted.data?.usage);
// 接口有记录时，可能包含 num_pages、credits_consumed、billing_breakdown。
```

用量字段可能缺失，表示服务未返回该项。最终扣费以账单为准。耗时较长的抽取可调高 `timeoutMs` 或使用异步接口。

```js
import { AdpError } from '@laiye-adp/sdk';

try {
  await client.documents.getExtract('YOUR_TASK_ID');
} catch (error) {
  if (!(error instanceof AdpError)) throw error;
  console.error({
    status: error.status,
    code: error.code,
    requestId: error.requestId,
    retryAfter: error.retryAfter,
    message: error.message,
  });
  // error.response 保留服务端原始响应；按业务需要在服务端处理。
}
```

HTTP 错误、非成功业务码、无效响应，以及传输中断会抛出 `AdpError`。网络类错误码包括 `TIMEOUT`、`ABORTED`、`TRANSPORT_ERROR`。SDK 不自动重试收费 POST；轮询超时后保存原任务 ID，稍后续查。

## 公开方法清单

以下方法均返回 `Promise`。请求体和查询参数按对应 [OpenAPI](https://adp-doc.laiye.com/api-reference/adp-api.yaml) 填写；SDK 不执行完整 JSON Schema 校验。

| 分组 | 方法 | 作用 |
| --- | --- | --- |
| `documents` | `parse(body, options?)` / `submitParse(body, options?)` / `getParse(taskId, options?)` | 同步解析、异步提交和查询 |
| `documents` | `extract(body, options?)` / `submitExtract(body, options?)` / `getExtract(taskId, options?)` | 按应用抽取 |
| `documents` | `extractDirect(body, options?)` | 高速自定义字段直接抽取 |
| `documents` | `convert(body, options?)` / `submitConversion(body, options?)` / `getConversion(taskId, options?)` | 文档转图片 |
| `documents` | `classify(body, options?)` / `submitClassification(body, options?)` / `getClassification(taskId, options?)` | 文档分类 |
| `documents` | `extractRouted(body, options?)` / `submitRoutedExtraction(body, options?)` / `getRoutedExtraction(taskId, options?)` | 路由抽取 |
| `documents` | `verifyInvoice(body, options?)` | 国内发票验真 |
| `applications` | `list(query?, options?)` / `listTemplates(query?, options?)` | 查询应用与模板 |
| `applications` | `create(body, options?)` / `update(body, options?)` / `delete(body, options?)` | 应用管理 |
| `applications` | `getConfig(body, options?)` / `recommendFields(body, options?)` | 获取配置、推荐字段 |
| `applications` | `publishVersion(body, options?)` / `deleteVersion(body, options?)` | 应用配置版本管理 |
| `webhooks` | `listEvents(query?, options?)` / `list(query?, options?)` | 查询事件类型与订阅 |
| `webhooks` | `create(body, options?)` / `update(body, options?)` / `delete(body, options?)` / `queryLogs(body, options?)` | 管理订阅、查询投递日志 |
| `account` | `getPayment(query?, options?)` | 查询积分账户 |
| `files` | `upload({ chunk, application_id?, sharing_scope?, fileName?, contentType? }, options?)` | 上传原文件，获取文件 ID 与下载地址 |
| `collaboration` | `getTask(taskId, options?)` / `submitResult(body, options?)` | 查询协同任务，提交确认或修正并完成审核 |

还提供以下顶层方法：

| 方法 | 返回与用途 |
| --- | --- |
| `client.request(operationId, { body?, query?, path?, signal? }?)` | 使用本包已收录的 OpenAPI operation ID 调用同一组接口；不支持任意未知 ID |
| `fileFromPath(path)` | `Promise<{ file_name, file_base64 }>` |
| `normalizeViewerResult(kind, response, preview?, imageUrl?)` | 同步返回查看结果结构，原始 OpenAPI 响应不变 |
| `createViewerHandler({ authorize, authorizeSubmit?, resolve?, client?, preview?, imageUrl?, reviewPreview? })` | 返回异步 `(message, principal) => ({ status, body })` 分发函数 |

方法签名见 [TypeScript 类型声明](src/index.d.ts)。请求和响应使用 OpenAPI 的 JSON 字段。

## 前端组件接入

### 接入关系

```text
浏览器中的文档查看或协同审核组件
  └─ 同源 POST /adp-sdk、GET 原文件/分页图片
       └─ 业务服务：登录、文件/任务权限、查看分发器
            └─ Node.js SDK → ADP OpenAPI
```

将 ADP API Key 保存在服务端，在现有 HTTP 框架的 `/adp-sdk` 路由中调用查看组件的分发函数。

### 同步结果：在业务服务保存并注册查看引用

Node.js 包没有内置结果存储或文件下载服务。下面展示一个应用自有的进程内缓存；生产接入可替换成已有数据库、对象存储或结果缓存。`principal.id` 必须来自业务服务已验证的登录会话。

```js
import { randomUUID } from 'node:crypto';
import { createViewerHandler, normalizeViewerResult } from '@laiye-adp/sdk';

const views = new Map();

// 在本次抽取成功后调用；response 是原始 OpenAPI 响应。
function registerView({ principal, response, bytes, name, mime, width, height }) {
  const ref = { kind: 'extract', id: randomUUID() };
  const preview = { url: '/adp-sdk?asset=' + ref.id, name, mime, width, height };
  views.set(ref.id, {
    owner: principal.id, ref, bytes, preview,
    result: normalizeViewerResult(ref.kind, response, preview),
  });
  return ref; // 从业务处理接口返回给浏览器。
}

const handleViewer = createViewerHandler({
  authorize: (principal, ref) => {
    const entry = views.get(ref.id);
    return entry?.owner === principal.id && entry.ref.kind === ref.kind;
  },
  resolve: ({ action, ref }) => {
    const entry = views.get(ref.id);
    if (!entry) return undefined;
    if (action === 'task.status') return { state: 'done', ref };
    if (action === 'viewer.preview') return entry.preview;
    return entry.result;
  },
});

// 放入已有 POST /adp-sdk 路由：读取 JSON、验证登录后调用。
async function viewerPost(parsedJSON, principal) {
  return handleViewer(parsedJSON, principal); // 按返回 status/body 写 HTTP 响应。
}

// 放入已有 GET /adp-sdk?asset=... 路由：每次下载都验证同一份权限。
function viewerAsset(assetId, principal) {
  const entry = views.get(assetId);
  if (!principal || !entry || entry.owner !== principal.id) return undefined;
  return { content: entry.bytes, contentType: entry.preview.mime, name: entry.preview.name };
}
```

`bytes` 是该次抽取对应的原文件字节。图片的 `width`、`height` 必须是与结果坐标一致的实际像素尺寸；缺少准确尺寸时省略，避免生成错误定位。缓存示例没有 TTL、容量上限或持久化，需按业务生命周期补齐。解析结果可用同一模式注册，只需将 `kind` 设为 `parse` 并传入解析响应。

### 异步任务：由 SDK 查询原任务

也可以让默认分发器按 `ref.id` 查询已有任务，无需先把结果复制到同步缓存：

```js
const handleAsyncViewer = createViewerHandler({
  client,
  authorize: async (principal, ref) => {
    // 业务系统检查该用户是否有权访问这个 kind/id。
    return taskAccess.canRead(principal.id, ref.kind, ref.id);
  },
  preview: async (ref, principal) => {
    // 业务系统返回对应原文件的同源预览地址及已知图片尺寸。
    return taskFiles.getPreview(principal.id, ref.kind, ref.id);
  },
  // 同步生成由业务系统提供并鉴权的图片地址。
  imageUrl: ({ ref, id }) => `/document-images/${encodeURIComponent(ref.id)}/${encodeURIComponent(id)}`,
});
```

`taskAccess`、`taskFiles` 是业务系统提供的服务，不是 SDK API。此模式中 `ref.id` 是 ADP 原始异步任务 ID。`task.status` 返回 `done`、`pending` 或 `error`；结果未完成时 `viewer.result` 返回 HTTP 409。组件的 `load(ref)` 不自动轮询，接入方可先通过 `task.status` 等待完成，再加载结果。

`imageUrl` 仅在当前任务通过授权后调用，接收当前 `ref`、`principal` 和图片块的 `id`、`page`、`index`、`sourceUrl`，同步返回同源路径；未提供或返回不安全路径时显示图片占位。回调中的 `sourceUrl` 仅用于服务端映射，其内容不可信；原始 Markdown 或 `imageMap` 中也可能包含同一引用，因此不要将 API Key 等凭据放入图片地址。业务系统必须将其绑定到当前任务、校验可访问的地址范围，并拒绝重定向和任意 URL 代理。示例中的 `/document-images/` GET 路由需要由业务系统自行实现，在访问图片时再次校验当前用户对任务及图片的权限。`normalizeViewerResult` 的第四个参数也可接收图片块映射函数，调用方需先完成授权。同一页完整 Markdown 中引用已映射图片块的地址也会使用该映射；其他跨源图片不会自动改写。

### 人机协同：复用查看入口

`createViewerHandler` 也处理人机协同的两个动作。沿用同一个 `POST /adp-sdk` 路由，宿主传入当前登录主体，并分别提供查看权限和审核提交权限：

```js
const sdk = createViewerHandler({
  client,
  authorize: (principal, ref) => taskAccess.canRead(principal.id, ref.kind, ref.id),
  authorizeSubmit: (principal, ref) => taskAccess.canReview(principal.id, ref.id),
  reviewPreview: async ({ principal, ref, task }) => {
    // 返回该任务已授权的同源文件地址；文件 GET 路由需再次校验权限。
    return taskFiles.getReviewPreview(principal.id, ref.id, task);
  },
});

await sdk({ version: 1, action: 'review.get',
  ref: { kind: 'collaboration', id: 'TASK_ID' } }, principal);
await sdk({ version: 1, action: 'review.submit',
  ref: { kind: 'collaboration', id: 'TASK_ID' },
  result: { file_task_id: 'TASK_ID', collaboration_result: [
    { field_name: 'invoice_number', field_type: 'string', field_values: ['INV-002'] },
  ] } }, principal);
```

`review.get` 返回 `{task, viewer}`，分发器使用 SDK 查询任务及其应用字段配置。`review.submit` 在提交前重新查询任务、校验待处理状态和字段类型；默认没有提交权限，必须显式设置 `authorizeSubmit`。可以提交已有字段的子集；它会拒绝已有多值的缩减和已有表格的清空。调用方提交后应再执行 `review.get` 核对最终状态和值；网络中断或结果不确定时先查询，不要自动重复提交。单个分发器实例会阻止同一任务并发提交；多实例需由业务系统协调。

如果传入自定义 `resolve`，审核动作也会交给该回调处理；业务代码需自行核验任务状态、字段类型和提交内容。分发器仍会执行读取与提交权限检查，并拒绝同一实例内对同一任务的并发提交。

`reviewPreview` 可返回 `{preview, pages, documentPreview}`：`preview` 是 PDF、PNG 或 JPEG 的同源原文描述；`pages` 是与文档页及坐标对应的分页图描述，包括 `page`、`width`、`height` 和 `preview`；Excel 或 Markdown 可返回 `documentPreview: {kind: 'spreadsheet'|'markdown', url, name}`。Excel URL 应返回适配组件的表格清单，图片地址也必须是经过授权的同源地址。未提供预览时仍能查看和编辑审核字段；原文和精确定位需要业务服务提供对应资源。以上 `taskAccess`、`taskFiles` 与资源 GET 路由由宿主实现。

### HTTP 路由与浏览器

| 路由 | 宿主需要做的事 |
| --- | --- |
| `POST /adp-sdk` | 读取 JSON 和当前登录主体，调用分发器，按 `{ status, body }` 写回 JSON |
| `GET /adp-sdk?asset=<id>` 或自定义文件路由 | 校验用户对文件/任务的权限，返回真实文件字节和正确的 `Content-Type` |

`authorize` 未通过时返回 404；缺少登录主体时返回 401；请求版本、动作或引用不合法时返回 400。原文件/分页图 GET 不由分发器代理，宿主需单独提供并校验权限。

在使用打包工具的前端项目中安装组件库，例如使用 Vite 的项目。

```sh
npm install @laiye-adp/web-components
```

文档查看页面导入 `document-viewer`，将业务服务返回的查看引用传给 `load(ref)`。

```html
<adp-document-viewer id="viewer" endpoint="/adp-sdk"></adp-document-viewer>
<script type="module">
  import "@laiye-adp/web-components/document-viewer";

  const ref = { kind: "extract", id: "YOUR_VIEWER_REFERENCE_ID" };
  await document.getElementById("viewer").load(ref);
</script>
```

协同审核页面导入 `collaboration-review`，将协同任务 ID 传给 `load(taskId)`。

```html
<adp-collaboration-review id="review" endpoint="/adp-sdk" transport="sdk"></adp-collaboration-review>
<script type="module">
  import "@laiye-adp/web-components/collaboration-review";

  await document.getElementById("review").load("YOUR_COLLABORATION_TASK_ID");
</script>
```

翻页、缩放、工具栏和事件见[组件文档](https://www.npmjs.com/package/@laiye-adp/web-components)。

### PDF 与定位边界

当前 Node.js 内置 `normalizeViewerResult` 会归一化单页图片的定位；需要同时提供匹配图片的 `width`、`height`。默认 PDF 适配提供全文/字段和页级导航，不自动读取或生成分页图片，也不保证 PDF 的精确区域高亮。

需要多页 PDF 精确联动时，用自定义 `resolve` 返回 [统一查看结果契约](contracts/viewer-result.schema.json)：为每页提供匹配的 `pages[].preview`、实际宽高，以及对应来源的归一化 `polygon`；所有图片仍通过业务服务同源提供。不要用 PDF 物理页尺寸代替抽取坐标对应的图片像素尺寸。`normalizeViewerResult` 不包含 PDF 懒转换或自动下载图片的机制。

## 本地验证

```bash
# 在本仓库根目录执行；不调用线上服务
npm test
```

## 许可

本 SDK 采用[来也商业许可](LICENSE)。
