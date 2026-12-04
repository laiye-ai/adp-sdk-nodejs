import { normalizeViewerResult, ViewerTaskError } from './viewer.js';

const objects = value => Array.isArray(value) ? value.filter(item => item && typeof item === 'object' && !Array.isArray(item)) : [];
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const pick = (value, keys) => Object.fromEntries(keys.filter(key => Object.hasOwn(value, key)).map(key => [key, structuredClone(value[key])]));
const types = { 1: 'string', 2: 'date', 3: 'table', 4: 'number' };
const nativeKeys = ['type', 'sheet_index', 'sheet_name', 'cell_range', 'image_id', 'anchor_range', 'image_bbox', 'image_size',
  'sheetIndex', 'sheetName', 'cellRange', 'imageId', 'anchorRange', 'imageBbox', 'imageSize'];
const fieldKeys = ['field_key', 'field_name'];
const valueKeys = ['field_value', 'field_value_translation', 'field_confidence', 'calibrated_confidence'];
const groups = ['extraction_result', 'collaboration_result', 'output_result'];

function data(response) {
  if (!record(response)) throw new ViewerTaskError(502, 'upstream_response');
  if (!Object.hasOwn(response, 'data')) return response;
  if ((Object.hasOwn(response, 'code') && response.code !== 'success') || !record(response.data)) {
    throw new ViewerTaskError(502, 'upstream_response');
  }
  return response.data;
}

function match(field, fields) {
  for (const key of fieldKeys) if (field[key]) {
    const item = fields.find(value => value[key] === field[key]);
    if (item) return item;
  }
  return {};
}

function identity(field, config = {}, related = {}) {
  const result = {};
  for (const key of fieldKeys) {
    const value = field[key] || config[key] || related[key];
    if (value) result[key] = value;
  }
  for (const item of [field, config, related]) {
    const kind = types[item.field_type] || item.field_type;
    if (['string', 'date', 'table', 'number'].includes(kind)) { result.field_type = kind; break; }
  }
  return result;
}

function references(value, depth = 0) {
  if (depth > 12) return [];
  if (Array.isArray(value)) return value.filter(item => record(item) || Array.isArray(item)).map(item => references(item, depth + 1));
  if (!record(value)) return [];
  const result = pick(value, ['page_no', 'page_num', 'points', 'search_text', ...nativeKeys]);
  for (const key of ['source_location', 'sourceLocation']) if (record(value[key])) result[key] = pick(value[key], nativeKeys);
  return result;
}

function values(raw) {
  const items = Array.isArray(raw) ? raw : raw == null ? [] : [raw];
  return items.filter(item => !Array.isArray(item)).map(item => {
    if (!record(item)) return { field_value: item };
    const value = pick(item, valueKeys);
    if (Object.hasOwn(item, 'references')) value.references = references(item.references);
    for (const key of ['source_location', 'sourceLocation']) if (record(item[key])) value[key] = pick(item[key], nativeKeys);
    return value;
  });
}

function reviewField(field, configs, relatedFields) {
  const config = match(field, configs);
  const related = match(field, relatedFields.filter(item => item.field_key));
  const result = { ...identity(field, config, related), ...pick(field, ['field_verify_state', 'field_confidence', 'calibrated_confidence', 'matched_reason']) };
  if (record(field.field_verify_detail)) result.field_verify_detail = pick(field.field_verify_detail, ['verification_passed', 'rule_matched', 'matched_reason']);
  if (Object.hasOwn(field, 'references')) result.references = references(field.references);
  for (const key of ['source_location', 'sourceLocation']) if (record(field[key])) result[key] = pick(field[key], nativeKeys);
  const rawValues = field.field_values ?? field.field_value ?? [];
  const legacy = Array.isArray(rawValues) && rawValues.some(Array.isArray);
  if (result.field_type === 'table' || legacy || (Array.isArray(field.table_values) && field.table_values.length)) {
    const columns = objects(config.sub_fields);
    const rows = Array.isArray(field.table_values) ? field.table_values : legacy ? rawValues : [];
    result.field_type = 'table';
    result.table_values = rows.filter(Array.isArray).map(row => objects(row).map(cell => reviewField(cell, columns, [])));
    result.columns = columns.map(column => identity(column));
    if (Array.isArray(field.table_verify_values)) result.table_verify_values = field.table_verify_values.filter(Array.isArray)
      .map(row => objects(row).map(cell => reviewField(cell, columns, [])));
  } else {
    result.field_values = values(rawValues);
    if (Object.hasOwn(field, 'field_verify_values')) result.field_verify_values = values(field.field_verify_values);
  }
  return result;
}

function sameOriginPath(value) {
  return typeof value === 'string' && /^\/(?![/\\])[^\\\u0000-\u001f\u007f]*$/.test(value);
}

/** Transform an authorized task and configuration into collaboration component data. */
export function normalizeReviewTask(taskResponse, configResponse = {}, resources = {}) {
  const task = data(taskResponse), config = data(configResponse);
  if (typeof task.id !== 'string' || !task.id || !Number.isInteger(task.task_state) || task.task_state < 1 || task.task_state > 6) {
    throw new ViewerTaskError(502, 'invalid_review_task');
  }
  if (config.app_id && config.app_id !== task.app_id) throw new ViewerTaskError(502, 'invalid_review_config');
  const configs = objects(config.extract_fields);
  const related = groups.flatMap(group => objects(task[group]));
  const result = pick(task, ['id', 'task_number', 'app_id', 'app_name', 'rule_id', 'rule_name', 'file_id', 'file_name', 'data_name',
    'task_state', 'task_state_name', 'created_at', 'updated_at', 'completed_time']);
  for (const group of groups) result[group] = objects(task[group]).map(field => reviewField(field, configs, related));
  for (const key of ['prev_task', 'next_task']) if (record(task[key]) && task[key].id) result[key] = { id: task[key].id };
  result.task_overall_validation = objects(task.task_overall_validation).map(field => reviewField(field, [], []));
  if (record(task.document_classification_detail)) result.document_classification_detail = { detected_ranges:
    objects(task.document_classification_detail.detected_ranges).map(item => pick(item, ['document_type', 'confidence_score', 'pages'])) };
  result.fields = [3, 4].includes(task.task_state) && Array.isArray(task.output_result) ? result.output_result :
    task.task_state === 2 ? result.collaboration_result : result.collaboration_result.length ? result.collaboration_result : result.extraction_result;

  if (!record(resources)) throw new ViewerTaskError(502, 'invalid_review_preview');
  const preview = resources.preview;
  if (preview != null && (!record(preview) || !sameOriginPath(preview.url) ||
      !['application/pdf', 'image/jpeg', 'image/png'].includes(preview.mime))) throw new ViewerTaskError(502, 'invalid_review_preview');
  if (resources.documentPreview != null) {
    const native = resources.documentPreview;
    if (!record(native) || !['spreadsheet', 'markdown'].includes(native.kind) || !sameOriginPath(native.url)) {
      throw new ViewerTaskError(502, 'invalid_review_preview');
    }
    result.document_preview = { kind: native.kind, url: native.url, name: typeof native.name === 'string' ? native.name : (result.file_name || '') };
  }
  const pages = [], pageNumbers = new Set();
  if (resources.pages != null && !Array.isArray(resources.pages)) throw new ViewerTaskError(502, 'invalid_review_preview');
  for (const item of resources.pages ?? []) {
    if (!record(item) || !Number.isSafeInteger(item.page) || item.page < 1 || !Number.isSafeInteger(item.width) || item.width < 1 ||
        !Number.isSafeInteger(item.height) || item.height < 1 || !record(item.preview) || !sameOriginPath(item.preview.url) ||
        !['image/jpeg', 'image/png'].includes(item.preview.mime) || pageNumbers.has(item.page)) throw new ViewerTaskError(502, 'invalid_review_preview');
    pageNumbers.add(item.page);
    pages.push({ page: item.page, width: item.width, height: item.height, markdown: '', blocks: [],
      preview: { url: item.preview.url, mime: item.preview.mime, name: item.preview.name || `page-${item.page}` } });
  }
  const sizes = new Map(pages.map(page => [page.page, { width: page.width, height: page.height }]));
  const viewer = normalizeViewerResult('extract', { extraction_result: result.fields }, preview, undefined, sizes);
  if (pages.length) viewer.pages = pages;
  return { task: result, viewer };
}

export function validateReviewSubmission(taskResponse, ref, payload, configResponse = {}) {
  const task = data(taskResponse), config = data(configResponse);
  if (task.id !== ref.id || task.task_state !== 2) throw new ViewerTaskError(409, 'review_not_pending');
  if (config.app_id && config.app_id !== task.app_id) throw new ViewerTaskError(502, 'invalid_review_config');
  const configs = objects(config.extract_fields);
  const names = objects(task.collaboration_result).map(field => field.field_name);
  if (!names.length || names.some(name => typeof name !== 'string' || !name) || new Set(names).size !== names.length ||
      !record(payload) || payload.file_task_id !== ref.id || !Array.isArray(payload.collaboration_result) || !payload.collaboration_result.length) {
    throw new ViewerTaskError(400, 'invalid_review_result');
  }
  const seen = new Set();
  for (const field of payload.collaboration_result) {
    if (!record(field) || !names.includes(field.field_name) || seen.has(field.field_name) ||
        !['string', 'date', 'table'].includes(field.field_type)) throw new ViewerTaskError(400, 'invalid_review_result');
    const saved = objects(task.collaboration_result).find(item => item.field_name === field.field_name);
    const related = ['extraction_result', 'collaboration_result', 'output_result'].flatMap(group => objects(task[group]));
    const declared = identity(saved, match(saved, configs), match(saved, related.filter(item => item.field_key))).field_type;
    if (!declared || !['string', 'date', 'table'].includes(declared) || declared !== field.field_type) {
      throw new ViewerTaskError(400, 'invalid_review_result');
    }
    const oldValues = saved.field_values ?? saved.field_value ?? [];
    const previousRows = Array.isArray(saved.table_values) ? saved.table_values :
      Array.isArray(oldValues) ? oldValues.filter(Array.isArray) : [];
    if (field.field_type === 'table') {
      if (Object.hasOwn(field, 'field_values') || !Array.isArray(field.table_values) || field.table_values.some(row =>
        !Array.isArray(row) || row.some(cell => !record(cell) || typeof cell.field_name !== 'string' || !cell.field_name ||
          !Array.isArray(cell.field_values) || cell.field_values.some(value => !record(value) || typeof value.field_value !== 'string' ||
            (Object.hasOwn(value, 'references') && !Array.isArray(value.references))) ||
          (Object.hasOwn(cell, 'references') && !Array.isArray(cell.references))))) {
        throw new ViewerTaskError(400, 'invalid_review_result');
      }
      if (previousRows.length && !field.table_values.length) throw new ViewerTaskError(409, 'unsupported_review_reduction');
    } else {
      if (Object.hasOwn(field, 'table_values') || !Array.isArray(field.field_values) ||
          field.field_values.some(value => typeof value !== 'string')) throw new ViewerTaskError(400, 'invalid_review_result');
      const previousValues = Array.isArray(oldValues) ? oldValues.filter(value => !Array.isArray(value)) : [oldValues];
      if (field.field_values.length < previousValues.length) throw new ViewerTaskError(409, 'unsupported_review_reduction');
    }
    seen.add(field.field_name);
  }
  return { file_task_id: ref.id, collaboration_result: payload.collaboration_result };
}
