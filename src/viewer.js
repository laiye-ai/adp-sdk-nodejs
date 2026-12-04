const items = value => Array.isArray(value) ? value : [];
const record = value => value != null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' ? value : '';

function positivePage(value) {
  const number = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  return Number.isSafeInteger(number) && number > 0 ? number : undefined;
}

function* references(value, depth = 0) {
  if (record(value)) yield value;
  else if (depth < 10) {
    for (const entry of items(value)) yield* references(entry, depth + 1);
  }
}

function sources(value, id, imageSize, defaultPage, pageSizes) {
  const result = [];
  for (const reference of references(value)) {
    const page = positivePage(reference.page_no ?? reference.page_num) ?? defaultPage;
    if (!page) continue;
    const points = items(reference.points).map(point =>
      Array.isArray(point) ? point : [point?.x, point?.y],
    );
    const source = { id: id + '-source-' + result.length, page };
    const size = pageSizes?.get(page) ?? (page === 1 ? imageSize : undefined);
    if (size && points.length >= 3 && points.every(([x, y]) =>
      Number.isFinite(x) && x >= 0 && x <= size.width &&
      Number.isFinite(y) && y >= 0 && y <= size.height
    )) {
      source.polygon = points.map(([x, y]) => [x / size.width, y / size.height]);
    }
    result.push(source);
  }
  return result;
}

function field(item, id, imageSize, pageSizes) {
  const rawValues = item.field_values ?? (item.field_value == null ? [] : [item]);
  const normalValues = items(rawValues).filter(value => !Array.isArray(value));
  const values = normalValues.map((value, index) => {
    const entry = record(value) ? value : { field_value: value };
    const valueId = id + '-value-' + index;
    const raw = entry.field_value;
    const references = entry.references?.length ? entry.references :
      (normalValues.length === 1 ? item.references : undefined);
    return {
      id: valueId,
      text: raw == null || typeof raw === 'object' ? '' : String(raw),
      sources: sources(references, valueId, imageSize, undefined, pageSizes),
    };
  });
  const table = item.table_values ?? items(rawValues).filter(Array.isArray);
  const rows = items(table).filter(Array.isArray).map((row, index) => {
    const rowId = id + '-row-' + index;
    return {
      id: rowId,
      cells: row.filter(record).map((cell, column) => field(cell, rowId + '-cell-' + column, imageSize, pageSizes)),
    };
  });
  return { id, name: text(item.field_name) || text(item.field_key) || id, values, rows };
}

function validPreview(preview) {
  if (!preview) return;
  if (typeof preview.url !== 'string' || !/^\/(?![/\\])[^\\\u0000-\u001f\u007f]*$/.test(preview.url) ||
    !['application/pdf', 'image/jpeg', 'image/png'].includes(preview.mime)) {
    throw new TypeError('Viewer preview must use an approved same-origin asset path and MIME type');
  }
  return { url: preview.url, mime: preview.mime, name: text(preview.name) };
}

function validPictureSource(value) {
  if (typeof value !== 'string' || !value || value.length > 4096 || /[\u0000-\u0020\u007f]/.test(value)) return false;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && Boolean(url.hostname) &&
      !url.username && !url.password && !url.hash;
  } catch { return false; }
}

// Compare decoded HTML attribute text with the source URL. This does not parse
// or render markup; the browser will independently sanitize the resulting HTML.
function decodeHtmlEntities(value) {
  const named = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>' };
  return value.replace(/&(?:#(x[0-9a-f]+|[0-9]+)|(amp|quot|apos|lt|gt));/gi, (original, numeric, name) => {
    if (name) return named[name.toLowerCase()];
    const code = Number.parseInt(numeric.replace(/^x/i, ''), /^x/i.test(numeric) ? 16 : 10);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
      ? String.fromCodePoint(code) : original;
  });
}

export function normalizeViewerResult(kind, response, preview, imageUrl, pageSizes) {
  const asset = validPreview(preview);
  const data = response?.data ?? response ?? {};
  const imageSize = asset?.mime.startsWith('image/') &&
    positivePage(preview.width) && positivePage(preview.height)
    ? { width: Number(preview.width), height: Number(preview.height) } : undefined;
  const pages = items(data.doc_recognize_result).filter(record).map((item, index) => {
    const page = positivePage(item.page_num) ?? index + 1;
    const details = items(item.document_details).filter(record);
    const blocks = details.map((detail, index) => {
      const id = 'page-' + page + '-block-' + index;
      if (detail.type === 'Picture') {
        // A host maps a task-scoped block ID to its own authorized same-origin
        // asset. The image block itself does not use the upstream URL as its src.
        const block = { id, markdown: '', kind: 'image', sources: sources(detail.position, id, imageSize, page) };
        if (['header_image', 'footer_image'].includes(detail.layout_label)) block.layoutLabel = detail.layout_label;
        const path = imageUrl?.({ id, page, index, sourceUrl: text(detail.text) });
        if (typeof path === 'string' && /^\/(?![/\\])[^\\\u0000-\u001f\u007f]*$/.test(path)) {
          block.image = { url: path, alt: '图片' };
        }
        return block;
      }
      return { id, markdown: text(detail.text), sources: sources(detail.position, id, imageSize, page) };
    });
    const markdown = text(item.document_content);
    const decoded = decodeHtmlEntities(markdown);
    const imageMap = {};
    details.forEach((detail, index) => {
      const sourceUrl = text(detail.text);
      if (detail.type === 'Picture' && validPictureSource(sourceUrl) && blocks[index].image && decoded.includes(sourceUrl)) {
        imageMap[sourceUrl] = blocks[index].image.url;
      }
    });
    return { page, markdown, blocks, ...(Object.keys(imageMap).length ? { imageMap } : {}),
      ...(page === 1 ? imageSize : {}) };
  });
  if (!pages.length && imageSize) pages.push({ page: 1, markdown: '', blocks: [], ...imageSize });
  const fields = items(data.extraction_result).filter(record).map((item, index) =>
    field(item, 'field-' + index, imageSize, pageSizes),
  );
  return { schemaVersion: 1, kind, ...(asset ? { preview: asset } : {}), pages, fields };
}

export function createTaskViewerResolver(client, preview, imageUrl) {
  return async ({ action, ref, principal }) => {
    if (action === 'viewer.preview') return validPreview(await preview?.(ref, principal));
    const response = ref.kind === 'parse' ? await client.documents.getParse(ref.id) :
      await client.documents.getExtract(ref.id);
    if (!record(response.data)) throw new ViewerTaskError(502, 'upstream_response');
    const status = response.data.status;
    const done = status === 4 || status === '4' || status === 'success';
    const state = done ? 'done' : ([0, 1, 2, '0', '1', '2', 'pending', 'running'].includes(status) ? 'pending' : 'error');
    if (action === 'task.status') {
      return { state, ref };
    }
    if (!done) throw new ViewerTaskError(409, 'task_' + state);
    return normalizeViewerResult(ref.kind, response, await preview?.(ref, principal),
      imageUrl ? block => imageUrl({ ...block, ref, principal }) : undefined);
  };
}

export class ViewerTaskError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}
