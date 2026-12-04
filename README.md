# ADP Node.js SDK

**English** · [简体中文](README_CN.md)

The Node.js SDK exposes 36 ADP OpenAPI operations for document processing, file uploads, app management, human review, webhooks, and account information. Use it directly in your application or expose a viewer endpoint that serves source files, Markdown, and extraction results to `adp-viewer-js`. Both uses can share one service.

## Requirements and installation

- Node.js 22 or later with ES modules. Save examples as `.mjs` files or set `"type": "module"` in your application’s `package.json`.
- The SDK uses only built-in Node.js functionality at runtime and includes TypeScript declarations.
- Published package: `@laiye-adp/sdk`. See [package.json](package.json) for the source version.

Install the SDK in your application project.

```bash
npm install @laiye-adp/sdk
```

Alternatively, pack the SDK and install the resulting tarball in your application.

```bash
# Run this from the root of the SDK repository.
npm pack
# Run this from your application directory, using the tarball generated above.
npm install /path/to/laiye-adp-sdk-2.0.0.tgz
```

## Configure the API key and region

Keep the API key on your backend and use a key issued for the configured region. [ADP China](https://adp.laiye.com?from=getkey) · [ADP Global](https://adp-global.laiye.com?from=getkey)

```powershell
# Current Windows PowerShell session
$env:ADP_API_KEY = "your API key"
```

```bash
# Current macOS or Linux shell session
export ADP_API_KEY='your API key'
```

```js
import { AdpClient } from '@laiye-adp/sdk';

const client = new AdpClient({ region: 'cn' });
// For the global region, supply a key issued for that region.
// const client = new AdpClient({ region: 'global', language: 'en' });
```

| Constructor option | Default and purpose |
| --- | --- |
| `apiKey` | Reads `process.env.ADP_API_KEY` by default. An explicit value takes precedence. |
| `region` | Defaults to `cn`. Choose `cn` or `global` to use the corresponding official service domain. |
| `baseURL` | Defaults to the host for the selected region. A trusted HTTPS origin or loopback HTTP origin such as `http://127.0.0.1:8000` can override it. |
| `tenant` | `laiye` |
| `language` | Defaults to `zh` and sets `Accept-Language`. For the global region, you can explicitly pass `en`. |
| `timeoutMs` | Defaults to `60000` milliseconds for each HTTP request. The asynchronous task has a separate lifetime. |
| `fetchImpl` | Defaults to `globalThis.fetch`. Supply a compatible transport or a test double as needed. |

## Files and request parameters

Pass JSON fields using their OpenAPI names, including snake_case. Each SDK call sends one request. Your application handles multi-file queues, batching, and concurrency.

```js
import { fileFromPath } from '@laiye-adp/sdk';

const file = await fileFromPath('./invoice.jpg');
// { file_name: 'invoice.jpg', file_base64: '...' }
```

`fileFromPath(path)` reads a local file on the server and returns its Base64 contents and name. Parsing and app-based extraction accept `file_url` or the pair `file_base64` and `file_name`. For `extractDirect`, construct its separate `file: { url }` or `file: { base64 }` object from the relevant value. The output of `fileFromPath` alone is not a complete direct extraction request.

Every API method accepts a final `{ signal }` option. Pass an `AbortSignal` to cancel the current HTTP request. GET methods take a query object as their first argument, POST methods take a body, and task query methods take the original task ID.

## Common operations

### Upload a file independently

```js
const uploaded = await client.files.upload({
  chunk: './invoice.pdf',
});
console.log(uploaded.data?.id, uploaded.data?.download_url);
```

`chunk` accepts a local path or a `Blob`. Paths and `File` inputs use the original filename unless you supply `fileName`. MIME type resolution uses `contentType` first, then the `Blob` type, then the extension, falling back to `application/octet-stream`. Optional fields are `application_id` (workflow app ID) and `sharing_scope` (`user` or `application`). Use the returned `data.download_url` with endpoints that accept file URLs. [File upload API](https://adp-doc.laiye.com/api-reference/adp-api/workflow-files/upload-doc-flow-file)

### Retrieve and submit a human review

Use `data.metadata.collaboration_task_id` from the asynchronous extraction response as `reviewId`. When the task state is `2`, submit the confirmed or corrected fields. A successful submission completes the review. Query the task again for `data.output_result`. [Human review API](https://adp-doc.laiye.com/api-reference/collaboration)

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

### Manage apps

```js
const apps = await client.applications.list({ ai_function: 1425, limit: 20, offset: 0 });
console.log(apps.data);

const created = await client.applications.create({
  app_name: 'High-speed purchase order extraction',
  ai_function: 1425,
  extract_fields: [
    { field_key: 'order_no', field_name: 'Order number', field_type: 'string', field_prompt: 'Extract the purchase order number' },
  ],
});
console.log(created);

// Use the actual app ID.
// await client.applications.getConfig({ app_id: 'YOUR_APP_ID' });
// await client.applications.update({ app_id: 'YOUR_APP_ID', app_name: 'New app name' });
// await client.applications.delete({ app_id: 'YOUR_APP_ID' });
```

Use these operations for your application’s app list, management pages, or background jobs. They can run alongside the viewer endpoint described below.

### Parse a document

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

Parsing returns full text, page-level Markdown, and document structure. Pass the parsing options supported by the current OpenAPI. For available modes and file limits, see the [parsing reference](https://adp-doc.laiye.com/api-reference/adp-api/document-parsing/overview).

### High-speed app extraction and one-off field extraction

Select a preset or custom high-speed app and call `extract` directly.

```js
const extracted = await client.documents.extract({
  app_id: 'ootb_r3s6t9u2v5w8x1y4z7a0b3c6d9e2',
  ...await fileFromPath('./invoice.jpg'),
  enable_highlight: true,
});
console.log(extracted.data?.extraction_result);
```

Choose a preset ID available to your account in its region. The example above uses the high-speed overseas invoice preset. High-speed extraction runs without a preceding parsing task.

For one-off fields, call `extractDirect` without creating an app or passing an app ID.

```js
const input = await fileFromPath('./contract.pdf');
const direct = await client.documents.extractDirect({
  file: { base64: input.file_base64 },
  fields: [
    { name: 'Contract number', prompt: 'Preserve the number format used in the source' },
    { name: 'Contract amount' },
  ],
});
console.log(direct.data?.extraction_result);
```

`fields` is a required array of 1–20 items. Each item needs a `name` and may include a `prompt`. For a URL input, use `file: { url: 'https://files.example.com/contract.pdf' }`. For local files, supply the encoded contents.

### Submit an asynchronous task and check its status

`submit*` submits the task once. Save the original ID and use it for subsequent queries. Your application controls polling.

```js
const submitted = await client.documents.submitExtract({
  app_id: 'YOUR_HIGH_SPEED_APP_ID',
  ...await fileFromPath('./invoice.jpg'),
  enable_highlight: true,
});
const taskId = submitted.data?.task_id;
if (typeof taskId !== 'string' || !taskId) throw new Error('No task ID was returned');

// Store the association between taskId, the current user, and the source file.
const current = await client.documents.getExtract(taskId);
console.log(current.data?.status, current.data?.usage);
```

If the task is pending, poll with backoff and an overall timeout, using the endpoint’s status definitions. Parsing uses `submitParse` and `getParse`. Classification and routed extraction have their own submit and query methods. `extractDirect` is synchronous.

### Credit usage and errors

Responses preserve the original OpenAPI JSON envelope and field names, including `code`, `message`, and `data`.

```js
console.log(extracted.data?.usage);
// When recorded, usage may include num_pages, credits_consumed, and billing_breakdown.
```

Use the values the service returns. Recorded credits reflect usage so far. The bill determines the final charge. Leave missing page counts and credit components unspecified. For a long-running synchronous extraction, increase `timeoutMs` or use an asynchronous endpoint.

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
  // error.response contains the original service response. Handle it on the server.
}
```

HTTP errors, unsuccessful business codes, invalid responses, and transport failures raise `AdpError`. Network error codes include `TIMEOUT`, `ABORTED`, and `TRANSPORT_ERROR`. The SDK leaves retries for billable POSTs to the caller. If polling times out, keep the original task ID and check again later.

## Public methods

The API methods below return a `Promise`. Supply request bodies and query parameters according to the [OpenAPI specification](https://adp-doc.laiye.com/api-reference/adp-api.yaml). Validate your inputs against the specification if you need full JSON Schema checks.

| Group | Methods | Purpose |
| --- | --- | --- |
| `documents` | `parse(body, options?)` / `submitParse(body, options?)` / `getParse(taskId, options?)` | Parse synchronously, submit an asynchronous parse task, or query its status |
| `documents` | `extract(body, options?)` / `submitExtract(body, options?)` / `getExtract(taskId, options?)` | Extract with an app |
| `documents` | `extractDirect(body, options?)` | Run high-speed direct extraction with a custom field list |
| `documents` | `convert(body, options?)` / `submitConversion(body, options?)` / `getConversion(taskId, options?)` | Convert documents to images |
| `documents` | `classify(body, options?)` / `submitClassification(body, options?)` / `getClassification(taskId, options?)` | Classify documents |
| `documents` | `extractRouted(body, options?)` / `submitRoutedExtraction(body, options?)` / `getRoutedExtraction(taskId, options?)` | Run routed extraction |
| `documents` | `verifyInvoice(body, options?)` | Verify mainland China invoices |
| `applications` | `list(query?, options?)` / `listTemplates(query?, options?)` | Retrieve apps and templates |
| `applications` | `create(body, options?)` / `update(body, options?)` / `delete(body, options?)` | Manage apps |
| `applications` | `getConfig(body, options?)` / `recommendFields(body, options?)` | Retrieve configuration and recommend fields |
| `applications` | `publishVersion(body, options?)` / `deleteVersion(body, options?)` | Manage app configuration versions |
| `webhooks` | `listEvents(query?, options?)` / `list(query?, options?)` | Retrieve event types and subscriptions |
| `webhooks` | `create(body, options?)` / `update(body, options?)` / `delete(body, options?)` / `queryLogs(body, options?)` | Manage subscriptions and retrieve delivery logs |
| `account` | `getPayment(query?, options?)` | Retrieve account credit information |
| `files` | `upload({ chunk, application_id?, sharing_scope?, fileName?, contentType? }, options?)` | Upload a source file and retrieve its ID and download URL |
| `collaboration` | `getTask(taskId, options?)` / `submitResult(body, options?)` | Retrieve a review task and submit confirmed or corrected fields to complete it |

The SDK also exports the following top-level methods.

| Methods | Return value and purpose |
| --- | --- |
| `client.request(operationId, { body?, query?, path?, signal? }?)` | Call an endpoint by an OpenAPI operation ID included in this SDK’s catalog |
| `fileFromPath(path)` | `Promise<{ file_name, file_base64 }>` |
| `normalizeViewerResult(kind, response, preview?, imageUrl?)` | Synchronously return a normalized viewer result while preserving the original OpenAPI response |
| `createViewerHandler({ authorize, authorizeSubmit?, resolve?, client?, preview?, imageUrl?, reviewPreview? })` | Return an asynchronous `(message, principal) => ({ status, body })` dispatcher |

For parameter and return types, see [src/index.d.ts](src/index.d.ts). Business requests and responses use generic JSON objects. The declarations cover the SDK interface without providing field-by-field models for every endpoint.

## Use the SDK with adp-viewer-js

### Request flow

```text
Browser running adp-viewer-js
  └─ Same-origin POST /adp-sdk and GET for the original file or page images
       └─ Application service checks the session and document or task permissions, then calls the viewer dispatcher
            └─ Node.js SDK → ADP OpenAPI
```

The browser uses the application’s session. The API key and calls to ADP stay on the backend. Keep your app management, parsing, and extraction routes and mount an additional `/adp-sdk` endpoint for the viewer. The dispatcher works with your existing HTTP framework. Your application starts the server and registers the routes.

### Store a synchronous result and return a viewer reference

The application owns result storage and file downloads. This example uses an in-process cache. In production, use your database, object storage, or result cache as appropriate. Derive `principal.id` from an authenticated session.

```js
import { randomUUID } from 'node:crypto';
import { createViewerHandler, normalizeViewerResult } from '@laiye-adp/sdk';

const views = new Map();

// Call after a successful extraction. response is the original OpenAPI response.
function registerView({ principal, response, bytes, name, mime, width, height }) {
  const ref = { kind: 'extract', id: randomUUID() };
  const preview = { url: '/adp-sdk?asset=' + ref.id, name, mime, width, height };
  views.set(ref.id, {
    owner: principal.id, ref, bytes, preview,
    result: normalizeViewerResult(ref.kind, response, preview),
  });
  return ref; // Return this reference from the processing endpoint to the browser.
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

// In the existing POST /adp-sdk route, parse JSON and authenticate the user first.
async function viewerPost(parsedJSON, principal) {
  return handleViewer(parsedJSON, principal); // Write the HTTP response using the returned status and body.
}

// In the existing GET /adp-sdk?asset=... route, check the same permissions on every download.
function viewerAsset(assetId, principal) {
  const entry = views.get(assetId);
  if (!principal || !entry || entry.owner !== principal.id) return undefined;
  return { content: entry.bytes, contentType: entry.preview.mime, name: entry.preview.name };
}
```

`bytes` holds the source file for this extraction. For images, provide the actual pixel `width` and `height` corresponding to the coordinates. Omit dimensions you cannot establish. Add expiry, capacity limits, and persistence appropriate for your application to the example cache. To register a parse result, use `kind` of `parse` and supply the parse response.

### Query the original asynchronous task

The default dispatcher can query an existing task by `ref.id` without first copying it into the synchronous result cache.

```js
const handleAsyncViewer = createViewerHandler({
  client,
  authorize: async (principal, ref) => {
    // Check whether this user may access the given kind and ID.
    return taskAccess.canRead(principal.id, ref.kind, ref.id);
  },
  preview: async (ref, principal) => {
    // Return the same-origin preview URL and known image dimensions for the original file.
    return taskFiles.getPreview(principal.id, ref.kind, ref.id);
  },
  // Synchronously return an image URL served and authorized by the application.
  imageUrl: ({ ref, id }) => `/document-images/${encodeURIComponent(ref.id)}/${encodeURIComponent(id)}`,
});
```

Your application supplies `taskAccess` and `taskFiles`. Here, `ref.id` is the original ADP asynchronous task ID. `task.status` returns `done`, `pending`, or `error`. `viewer.result` returns HTTP 409 while the result is pending. Poll `task.status` before calling the component’s `load(ref)`. The component leaves polling to the caller.

After authorization, `imageUrl` receives `ref`, `principal`, and the image block’s `id`, `page`, `index`, and `sourceUrl`. Return a same-origin path synchronously. The viewer shows a placeholder for a missing or unsafe mapping. Treat `sourceUrl` as untrusted input for server-side mapping. It may also appear in the original Markdown or `imageMap`, so keep credentials out of image URLs. Bind each image to its task, validate permitted source addresses, and reject redirects and arbitrary URL proxying. Implement the example’s `/document-images/` GET route and check access to both the task and the image on each request. The fourth argument to `normalizeViewerResult` also accepts an image block mapping function. Authorize access before calling it. Full-page Markdown reuses mapped URLs for the corresponding blocks. Other cross-origin images are left as supplied.

### Handle human review through the viewer endpoint

`createViewerHandler` handles both human review actions on the same `POST /adp-sdk` route. Pass the authenticated principal from your host and configure separate permissions for viewing and submitting a review.

```js
const sdk = createViewerHandler({
  client,
  authorize: (principal, ref) => taskAccess.canRead(principal.id, ref.kind, ref.id),
  authorizeSubmit: (principal, ref) => taskAccess.canReview(principal.id, ref.id),
  reviewPreview: async ({ principal, ref, task }) => {
    // Return a same-origin file URL authorized for this task. Recheck access on the file GET route.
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

`review.get` returns `{task, viewer}` after the dispatcher loads the task and its app’s field configuration through the SDK. Before `review.submit`, it reloads the task, checks its pending state, and validates field types. Set `authorizeSubmit` explicitly to enable submissions. A submission may include a subset of existing fields. The handler rejects reductions of existing multi-value fields and attempts to clear an existing table. After submitting, call `review.get` to check the final state and values. Query first if the network failed or the outcome is uncertain. One dispatcher instance blocks concurrent submissions for the same task. Coordinate across instances in the host application.

A custom `resolve` callback also receives review actions. Validate the task state, field types, and submitted content in that callback. The dispatcher still enforces read and submit permissions and rejects concurrent submissions for the same task within the instance.

Use `<adp-collaboration-review endpoint="/adp-sdk" transport="sdk"></adp-collaboration-review>` in the frontend and call `review.load(taskId)`. The component loads and submits reviews through these actions, then queries the result after submission. Dispatch the same route to `sdk`.

`reviewPreview` may return `{preview, pages, documentPreview}`. Use `preview` for a same-origin PDF, PNG, or JPEG source. Each entry in `pages` describes an image matching the document page and its coordinates, with `page`, `width`, `height`, and `preview`. For Excel or Markdown, supply `documentPreview: {kind: 'spreadsheet'|'markdown', url, name}`. An Excel URL must return a spreadsheet manifest compatible with the component. Any embedded image URLs must also use authorized, same-origin routes. Review fields remain visible and editable without previews. Original documents and precise highlights require matching resources. The host implements `taskAccess`, `taskFiles`, and the resource GET routes.

### HTTP routes and browser integration

| Route | Host application responsibilities |
| --- | --- |
| `POST /adp-sdk` | Decode the JSON and identify the authenticated principal. Call the dispatcher and write the JSON response using `{ status, body }`. |
| `GET /adp-sdk?asset=<id>` or a custom file route | Check the user’s permission for the file or task and return the file bytes with the correct `Content-Type` |
| `GET /adp-viewer-js/*` | Serve the component’s static files, including its relative imports and stylesheets |

Access denied by `authorize` returns 404. A missing principal returns 401. Invalid request versions, actions, or references return 400. The host serves original files and page images through separate GET routes and checks access on each request.

Serve the `adp-viewer-js` package files as same-origin static assets, then use the component in HTML.

```html
<script type="module" src="/adp-viewer-js/document-viewer.js"></script>
<adp-document-viewer id="viewer" endpoint="/adp-sdk"></adp-document-viewer>
<script type="module">
  await customElements.whenDefined('adp-document-viewer');
  const viewer = document.getElementById('viewer');
  // ref is the viewer reference returned by the processing endpoint. The server checks access separately.
  // await viewer.load(ref);
</script>
```

For colors, custom buttons, paging, zoom, fit-to-width, and events, see `adp-viewer-js/README.md`. These controls operate in the browser without resubmitting billable tasks.

### PDF previews and source locations

The built-in `normalizeViewerResult` normalizes source locations for single-page images when you supply matching `width` and `height` values. The default PDF adapter provides text, fields, and page navigation. It does not fetch or generate page images for precise PDF highlights.

For precise highlighting across PDF pages, use a custom `resolve` callback to return the [viewer result schema](contracts/viewer-result.schema.json). For each page, provide a matching `pages[].preview`, actual width and height, and the normalized `polygon` for the corresponding source. Extraction pixel coordinates require the matching page image dimensions. Using physical PDF page sizes would produce incorrect highlights. `normalizeViewerResult` leaves page conversion and image downloads to the application.

## Local verification

```bash
# Run from the SDK repository root. The tests use no live service.
npm test
```

A runnable backend and frontend example is in `adp-viewer-js/examples/python-html/`. It demonstrates same-origin integration with a Python service. For Node.js, mount the dispatcher in your own HTTP service as shown above.

## Releases and license

Push a version tag such as `v2.0.1` to test and build the tagged version, publish it to npm, and create a GitHub Release. Run the Release workflow manually to verify a build without publishing.

This SDK is distributed under the [Laiye Commercial License Agreement](LICENSE).
