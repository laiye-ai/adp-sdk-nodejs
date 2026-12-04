export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };
export type QueryValue = string | number | boolean | null;
export type Query = Record<string, QueryValue | QueryValue[] | undefined>;
export type RequestOptions = { signal?: AbortSignal };
type Read = (query?: Query, options?: RequestOptions) => Promise<JsonObject>;
type Send = (body: object, options?: RequestOptions) => Promise<JsonObject>;
type TaskRead = (taskId: string, options?: RequestOptions) => Promise<JsonObject>;

export interface FileUploadBody {
  chunk: string | Blob;
  application_id?: string;
  sharing_scope?: 'user' | 'application';
  fileName?: string;
  contentType?: string;
}

export interface ClientOptions {
  apiKey?: string;
  region?: 'cn' | 'global';
  baseURL?: string;
  tenant?: string;
  language?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export class AdpError extends Error {
  status?: number;
  code?: string | number | null;
  response?: Json;
  requestId?: string;
  retryAfter?: string;
}

export class AdpClient {
  constructor(options?: ClientOptions);
  readonly documents: {
    parse: Send; submitParse: Send; getParse: TaskRead;
    extract: Send; submitExtract: Send; getExtract: TaskRead; extractDirect: Send;
    convert: Send; submitConversion: Send; getConversion: TaskRead;
    classify: Send; submitClassification: Send; getClassification: TaskRead;
    extractRouted: Send; submitRoutedExtraction: Send; getRoutedExtraction: TaskRead; verifyInvoice: Send;
  };
  readonly applications: {
    list: Read; create: Send; update: Send; delete: Send; getConfig: Send;
    listTemplates: Read; recommendFields: Send; publishVersion: Send; deleteVersion: Send;
  };
  readonly webhooks: { listEvents: Read; create: Send; list: Read; update: Send; delete: Send; queryLogs: Send };
  readonly account: { getPayment: Read };
  readonly files: { upload: (body: FileUploadBody, options?: RequestOptions) => Promise<JsonObject> };
  readonly collaboration: { getTask: TaskRead; submitResult: Send };
  request(operationId: 'uploadDocFlowFile', options: RequestOptions & {
    body: FileUploadBody; query?: Query;
  }): Promise<JsonObject>;
  request(operationId: string, options?: RequestOptions & {
    body?: object; query?: Query; path?: Record<string, string>;
  }): Promise<JsonObject>;
}

export function fileFromPath(path: string): Promise<{ file_name: string; file_base64: string }>;
export type DocumentViewerRef = { kind: 'parse' | 'extract'; id: string };
export type ReviewViewerRef = { kind: 'collaboration'; id: string };
export type ViewerRef = DocumentViewerRef | ReviewViewerRef;
export type ViewerAction = 'task.status' | 'viewer.result' | 'viewer.preview' | 'review.get' | 'review.submit';
export type ViewerPreview = {
  url: string; mime: 'application/pdf' | 'image/jpeg' | 'image/png'; name?: string;
  width?: number; height?: number;
};
export type ViewerImageBlock = { id: string; page: number; index: number; sourceUrl: string };
export type ReviewPreview = {
  preview?: ViewerPreview;
  pages?: Array<{ page: number; width: number; height: number;
    preview: { url: string; mime: 'image/jpeg' | 'image/png'; name?: string } }>;
  documentPreview?: { kind: 'spreadsheet' | 'markdown'; url: string; name?: string };
};
export function normalizeViewerResult(kind: DocumentViewerRef['kind'], response: JsonObject, preview?: ViewerPreview,
  imageUrl?: (block: ViewerImageBlock) => string | null | undefined): JsonObject;
export function normalizeReviewTask(task: JsonObject, config?: JsonObject, resources?: ReviewPreview): JsonObject;
export function createViewerHandler<Principal>({
  authorize, authorizeSubmit, resolve, client, preview, imageUrl, reviewPreview,
}: {
  authorize: (principal: Principal, ref: ViewerRef) => boolean | Promise<boolean>;
  authorizeSubmit?: (principal: Principal, ref: ReviewViewerRef) => boolean | Promise<boolean>;
  client?: AdpClient;
  preview?: (ref: DocumentViewerRef, principal: Principal) => ViewerPreview | undefined | Promise<ViewerPreview | undefined>;
  imageUrl?: (block: ViewerImageBlock & { ref: DocumentViewerRef; principal: Principal }) => string | null | undefined;
  reviewPreview?: (context: { ref: ReviewViewerRef; principal: Principal; task: JsonObject }) => ReviewPreview | undefined | Promise<ReviewPreview | undefined>;
  resolve?: (request: { principal: Principal; ref: ViewerRef; action: ViewerAction; result?: JsonObject }) => object | undefined | Promise<object | undefined>;
}): (message: unknown, principal?: Principal) => Promise<{ status: number; body: object }>;
