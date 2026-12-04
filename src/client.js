import { openAsBlob } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import catalog from './operations.json' with { type: 'json' };
import { createTaskViewerResolver, ViewerTaskError } from './viewer.js';
import { normalizeReviewTask, validateReviewSubmission } from './review.js';
export { normalizeViewerResult } from './viewer.js';
export { normalizeReviewTask } from './review.js';

const REGIONS = Object.freeze({
  cn: 'https://adp.laiye.com',
  global: 'https://adp-global.laiye.com',
});
const OPERATIONS = new Map(
  Object.values(catalog).flatMap((group) =>
    Object.values(group).map((entry) => [entry.operationId, entry]),
  ),
);
const UPLOAD_MIME_TYPES = {
  '.pdf': 'application/pdf',
  '.ofd': 'application/ofd',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.bmp': 'image/bmp',
  '.tif': 'image/tiff',
  '.tiff': 'image/tiff',
  '.webp': 'image/webp',
  '.txt': 'text/plain',
  '.csv': 'text/csv',
  '.md': 'text/markdown',
};

export class AdpError extends Error {
  constructor(message, options = {}) {
    super(message, { cause: options.cause });
    this.name = 'AdpError';
    this.status = options.status;
    this.code = options.code;
    this.response = options.response;
    this.requestId = options.requestId;
    this.retryAfter = options.retryAfter;
  }
}

function endpointOrigin(value) {
  const url = new URL(value);
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (
    url.username || url.password || url.search || url.hash || url.pathname !== '/' ||
    (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))
  ) {
    throw new TypeError('baseURL must be an HTTPS origin or a loopback HTTP origin');
  }
  return url.origin;
}

function pathArgument(value, name) {
  if (typeof value !== 'string' || !value.trim() || value === '.' || value === '..') {
    throw new TypeError('Missing or invalid path parameter: ' + name);
  }
  return encodeURIComponent(value);
}

function addQuery(url, query) {
  for (const [name, value] of Object.entries(query ?? {})) {
    for (const item of Array.isArray(value) ? value : [value]) {
      if (item == null) continue;
      if (!['string', 'number', 'boolean'].includes(typeof item)) {
        throw new TypeError('Invalid query value for ' + name);
      }
      url.searchParams.append(name, String(item));
    }
  }
}

function uploadMimeType(fileName) {
  return UPLOAD_MIME_TYPES[extname(fileName).toLowerCase()] ?? 'application/octet-stream';
}

async function fileUploadBody(body) {
  const { chunk, application_id, sharing_scope, fileName, contentType } = body ?? {};
  if (application_id != null && typeof application_id !== 'string') {
    throw new TypeError('application_id must be a string');
  }
  if (sharing_scope != null && sharing_scope !== 'user' && sharing_scope !== 'application') {
    throw new TypeError('sharing_scope must be user or application');
  }
  let file;
  let name = fileName;
  if (typeof chunk === 'string') {
    name ??= basename(chunk);
    file = await openAsBlob(chunk, { type: contentType ?? uploadMimeType(name) });
  } else if (chunk instanceof Blob) {
    name ??= chunk instanceof File ? chunk.name : 'blob';
    const type = contentType ?? (chunk.type || uploadMimeType(name));
    file = chunk.type === type ? chunk : chunk.slice(0, chunk.size, type);
  } else {
    throw new TypeError('chunk must be a local file path or a Blob');
  }

  const form = new FormData();
  form.set('chunk', file, name);
  if (application_id != null) form.set('application_id', application_id);
  if (sharing_scope != null) form.set('sharing_scope', sharing_scope);
  return form;
}

function operationMethod(client, entry) {
  if (entry.path.includes('{task_id}')) {
    return (id, options) => client.request(entry.operationId, {
      ...options, path: { task_id: id },
    });
  }
  if (entry.method === 'GET') {
    return (query, options) => client.request(entry.operationId, { ...options, query });
  }
  return (body, options) => client.request(entry.operationId, { ...options, body });
}

export class AdpClient {
  #apiKey;
  #origin;
  #prefix;
  #language;
  #timeout;
  #fetch;

  constructor({
    apiKey = process.env.ADP_API_KEY,
    region = 'cn',
    baseURL,
    tenant = 'laiye',
    language = 'zh',
    timeoutMs = 60_000,
    fetchImpl = globalThis.fetch,
  } = {}) {
    const regionURL = REGIONS[region];
    if (!Object.hasOwn(REGIONS, region)) throw new TypeError('region must be cn or global');
    if (typeof apiKey !== 'string' || !apiKey.trim()) {
      throw new TypeError('Set ADP_API_KEY or pass apiKey. Get a key at ' + regionURL + '?from=getkey');
    }
    if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647) {
      throw new TypeError('timeoutMs must be a positive integer within the supported range');
    }
    this.#apiKey = apiKey.trim();
    this.#origin = endpointOrigin(baseURL ?? regionURL);
    this.#prefix = this.#origin + '/open/agentic_doc_processor/' + pathArgument(tenant, 'tenant') + '/v1';
    this.#language = language;
    this.#timeout = timeoutMs;
    this.#fetch = fetchImpl;
    for (const [group, methods] of Object.entries(catalog)) {
      const members = Object.fromEntries(Object.entries(methods).map(([name, entry]) =>
        [name, operationMethod(this, entry)],
      ));
      Object.defineProperty(this, group, { value: Object.freeze(members), enumerable: true });
    }
  }

  async request(operationId, { body, query, path, signal } = {}) {
    const operation = OPERATIONS.get(operationId);
    if (!operation) throw new TypeError('Unknown ADP operation: ' + operationId);
    const isFileUpload = operationId === 'uploadDocFlowFile';
    const route = operation.path.replace(/\{(\w+)\}/g, (_, name) => pathArgument(path?.[name], name));
    const base = route.startsWith('/open/') ? this.#origin : this.#prefix;
    const url = new URL(base + route);
    addQuery(url, query);
    const headers = {
      'X-API-KEY': this.#apiKey,
      'Accept-Language': this.#language,
      Accept: 'application/json',
    };
    let encoded;
    if (isFileUpload) {
      encoded = await fileUploadBody(body);
    } else if (body !== undefined) {
      if (operation.method === 'GET') throw new TypeError('A GET operation cannot have a body');
      headers['Content-Type'] = 'application/json';
      encoded = JSON.stringify(body);
    }

    const timeout = AbortSignal.timeout(this.#timeout);
    const requestSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let response;
    let responseText;
    try {
      response = await this.#fetch(url, {
        method: operation.method, headers, body: encoded, signal: requestSignal, redirect: 'manual',
      });
      responseText = await response.text();
    } catch (cause) {
      let code = 'TRANSPORT_ERROR';
      if (timeout.aborted) code = 'TIMEOUT';
      else if (signal?.aborted) code = 'ABORTED';
      throw new AdpError('ADP request failed: ' + code, { code, cause });
    }

    let payload;
    try {
      payload = JSON.parse(responseText);
    } catch {
      payload = responseText;
    }
    const objectPayload = payload && typeof payload === 'object' && !Array.isArray(payload);
    const hasBusinessCode = objectPayload && Object.hasOwn(payload, 'code');
    const businessError = hasBusinessCode && payload.code !== 'success' && !(isFileUpload && payload.code === 200);
    if (!response.ok || businessError || !objectPayload) {
      const details = objectPayload ? payload.message || payload.detail : undefined;
      throw new AdpError(typeof details === 'string' && details ? details : 'ADP returned HTTP ' + response.status, {
        status: response.status,
        code: hasBusinessCode ? payload.code : (response.ok ? 'INVALID_RESPONSE' : undefined),
        response: payload,
        requestId: response.headers.get('X-Request-ID') ?? undefined,
        retryAfter: response.headers.get('Retry-After') ?? undefined,
      });
    }
    return payload;
  }
}

export async function fileFromPath(path) {
  return { file_name: basename(path), file_base64: (await readFile(path)).toString('base64') };
}

const VIEWER_ACTIONS = new Set(['task.status', 'viewer.result', 'viewer.preview']);
const REVIEW_ACTIONS = new Set(['review.get', 'review.submit']);
const VIEWER_KINDS = new Set(['parse', 'extract']);

// Mount the returned function in a server route after reading JSON and authenticating the caller.
export function createViewerHandler({ authorize, authorizeSubmit, resolve, client, preview, imageUrl, reviewPreview }) {
  if (typeof authorize !== 'function' || (typeof resolve !== 'function' && !client?.documents)) {
    throw new TypeError('authorize and an SDK client or resolver are required');
  }
  const viewerDispatch = resolve ?? createTaskViewerResolver(client, preview, imageUrl);
  const inFlightReviews = new Set();
  return async (message, principal) => {
    if (principal == null || (typeof principal === 'string' && !principal.trim())) {
      return { status: 401, body: { error: 'unauthenticated' } };
    }
    const { version, action, ref, result } = message ?? {};
    const isReview = REVIEW_ACTIONS.has(action);
    if (version !== 1 || !(isReview ? ref?.kind === 'collaboration' : VIEWER_ACTIONS.has(action) && VIEWER_KINDS.has(ref?.kind)) ||
      typeof ref?.id !== 'string' || !(isReview ? /^[A-Za-z0-9_-]{1,128}$/ : /^[A-Za-z0-9_-]{1,256}$/).test(ref.id)) {
      return { status: 400, body: { error: 'invalid_request' } };
    }
    if (!await authorize(principal, ref)) return { status: 404, body: { error: 'not_found' } };
    if (action === 'review.submit' && (typeof authorizeSubmit !== 'function' || !await authorizeSubmit(principal, ref))) {
      return { status: 403, body: { error: 'forbidden' } };
    }
    if (action === 'review.submit') {
      if (!result || typeof result !== 'object' || Array.isArray(result) || result.file_task_id !== ref.id ||
          !Array.isArray(result.collaboration_result) || !result.collaboration_result.length) {
        return { status: 400, body: { error: 'invalid_review_result' } };
      }
      if (inFlightReviews.has(ref.id)) return { status: 409, body: { error: 'review_submission_in_flight' } };
      inFlightReviews.add(ref.id);
    }
    try {
      let body;
      if (resolve || !isReview) body = await viewerDispatch({ action, ref, principal, ...(isReview ? { result } : {}) });
      else {
        if (!client?.collaboration?.getTask || !client?.collaboration?.submitResult) throw new ViewerTaskError(501, 'review_unavailable');
        const task = await client.collaboration.getTask(ref.id);
        const source = task?.data ?? task;
        if (source?.id !== ref.id) throw new ViewerTaskError(502, 'invalid_review_task');
        if (action === 'review.submit' && source.task_state !== 2) throw new ViewerTaskError(409, 'review_not_pending');
        const config = source.app_id ? await client.applications.getConfig({ app_id: source.app_id }) : {};
        if (action === 'review.submit') {
          body = await client.collaboration.submitResult(validateReviewSubmission(task, ref, result, config));
        } else {
          const resources = reviewPreview ? await reviewPreview({ ref, principal, task: source }) : {};
          body = normalizeReviewTask(task, config, resources ?? {});
        }
      }
      if (body === undefined) return { status: 404, body: { error: 'not_found' } };
      return { status: 200, body };
    } catch (error) {
      if (error instanceof ViewerTaskError) {
        return { status: error.status, body: { error: error.code } };
      }
      if (error instanceof AdpError) {
        if (action === 'review.submit') return { status: 502, body: { error: 'upstream_error' } };
        return error.status === 404 ? { status: 404, body: { error: 'not_found' } } :
          { status: 502, body: { error: 'upstream_error' } };
      }
      throw error;
    } finally {
      if (action === 'review.submit') inFlightReviews.delete(ref.id);
    }
  };
}
