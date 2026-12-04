import assert from 'node:assert/strict';
import test from 'node:test';
import { AdpClient, createViewerHandler, normalizeReviewTask } from '../src/client.js';

const task = {
  id: 'review-1', app_id: 'app-1', file_name: 'invoice.pdf', task_state: 2,
  secret_not_for_browser: 'never expose',
  extraction_result: [{ field_key: 'invoice', field_name: 'invoice_number', field_values: [{ field_value: 'INV-001' }] }],
  collaboration_result: [
    { field_name: 'invoice_number', field_verify_state: 2, field_values: [{ field_value: 'INV-001',
      references: [{ page_no: 1, points: [{ x: 10, y: 10 }, { x: 30, y: 10 }, { x: 30, y: 20 }] }] }] },
    { field_name: 'items', table_values: [[{ field_name: 'name', field_values: [{ field_value: 'Pencil' }] }]] },
  ],
};
const config = { app_id: 'app-1', extract_fields: [
  { field_key: 'invoice', field_name: 'invoice_number', field_type: 1 },
  { field_name: 'items', field_type: 3, sub_fields: [{ field_name: 'name', field_key: 'name', field_type: 1 }] },
] };
const request = action => ({ version: 1, action, ref: { kind: 'collaboration', id: 'review-1' } });
const submission = { file_task_id: 'review-1', collaboration_result: [
  { field_name: 'invoice_number', field_type: 'string', field_values: ['INV-002'] },
  { field_name: 'items', field_type: 'table', table_values: [[{ field_name: 'name', field_values: [{ field_value: 'Pencil' }] }]] },
] };

function makeClient() {
  const calls = [];
  const client = new AdpClient({ apiKey: 'not-exposed', fetchImpl: async (url, init) => {
    const path = new URL(url).pathname;
    calls.push({ path, method: init.method, body: init.body ? JSON.parse(init.body) : undefined });
    if (path.endsWith('/collaboration/task/review-1')) return Response.json({ code: 'success', data: task });
    if (path.endsWith('/app-manage/config')) return Response.json({ code: 'success', data: config });
    if (path.endsWith('/collaboration/result/update')) return Response.json({ code: 'success', data: { file_status: 4 } });
    return Response.json({ code: 'not_found' }, { status: 404 });
  } });
  return { client, calls };
}

test('review.get uses authorized task/config and prepares matching PDF page image coordinates', async () => {
  const { client, calls } = makeClient();
  const handler = createViewerHandler({ client, authorize: p => p === 'owner',
    reviewPreview: async ({ ref, principal, task: loaded }) => {
      assert.equal(ref.id, loaded.id); assert.equal(principal, 'owner');
      return { preview: { url: '/secure/review-1.pdf', mime: 'application/pdf', name: 'invoice.pdf' }, pages: [
        { page: 1, width: 100, height: 100, preview: { url: '/secure/page.png', mime: 'image/png' } },
      ] };
    },
  });
  assert.equal((await handler(request('review.get'))).status, 401);
  assert.equal((await handler(request('review.get'), 'other')).status, 404);
  assert.equal(calls.length, 0);
  const response = await handler(request('review.get'), 'owner');
  assert.equal(response.status, 200);
  assert.equal(response.body.task.fields[0].field_type, 'string');
  assert.equal(response.body.task.fields[1].field_type, 'table');
  assert.equal(response.body.task.fields[1].columns[0].field_name, 'name');
  assert.equal(response.body.task.fields[0].field_verify_state, 2);
  assert.equal(response.body.task.secret_not_for_browser, undefined);
  assert.deepEqual(response.body.viewer.fields[0].values[0].sources[0].polygon, [[.1, .1], [.3, .1], [.3, .2]]);
  assert.equal(response.body.viewer.pages[0].preview.url, '/secure/page.png');
  assert.deepEqual(calls.map(call => call.path.split('/v1')[1]), ['/collaboration/task/review-1', '/app-manage/config']);
});

test('review.submit requires explicit write authorization and validates task, state and fields before one submit', async () => {
  const { client, calls } = makeClient();
  const denied = createViewerHandler({ client, authorize: () => true });
  assert.equal((await denied({ ...request('review.submit'), result: submission }, 'owner')).status, 403);
  assert.equal(calls.length, 0);
  const handler = createViewerHandler({ client, authorize: () => true, authorizeSubmit: p => p === 'writer' });
  assert.equal((await handler({ ...request('review.submit'), result: submission }, 'owner')).status, 403);
  assert.equal(calls.length, 0);
  const wrong = { ...submission, file_task_id: 'another-task' };
  assert.equal((await handler({ ...request('review.submit'), result: wrong }, 'writer')).status, 400);
  assert.equal(calls.filter(call => call.path.endsWith('/collaboration/result/update')).length, 0);
  const number = { ...submission, collaboration_result: [{ field_name: 'invoice_number', field_type: 'number' }] };
  assert.equal((await handler({ ...request('review.submit'), result: number }, 'writer')).status, 400);
  const ok = await handler({ ...request('review.submit'), result: submission }, 'writer');
  assert.equal(ok.status, 200);
  const writes = calls.filter(call => call.path.endsWith('/collaboration/result/update'));
  assert.equal(writes.length, 1); assert.deepEqual(writes[0].body, submission);
});

test('review preview permits only same-origin document sources and output state fields', () => {
  const done = { ...task, task_state: 4, output_result: [{ field_name: 'invoice_number', field_type: 'string', field_values: ['INV-002'] }] };
  const shown = normalizeReviewTask(done, config, { documentPreview: { kind: 'markdown', url: '/files/doc.md' } });
  assert.equal(shown.task.fields[0].field_values[0].field_value, 'INV-002');
  assert.equal(shown.task.document_preview.url, '/files/doc.md');
  for (const url of ['https://other.example/x', '//other.example/x', '/\\other', '/\ninjection']) {
    assert.throws(() => normalizeReviewTask(done, config, { documentPreview: { kind: 'spreadsheet', url } }));
  }
  assert.throws(() => normalizeReviewTask(task, { ...config, app_id: 'different' }));
});

test('upstream review submission errors remain uncertain and are not automatically retried', async () => {
  let writes = 0;
  const client = new AdpClient({ apiKey: 'test', fetchImpl: async url => {
    const path = new URL(url).pathname;
    if (path.endsWith('/collaboration/task/review-1')) return Response.json({ code: 'success', data: task });
    if (path.endsWith('/app-manage/config')) return Response.json({ code: 'success', data: config });
    writes++;
    return Response.json({ code: 'error' }, { status: 400 });
  } });
  const handler = createViewerHandler({ client, authorize: () => true, authorizeSubmit: () => true });
  const response = await handler({ ...request('review.submit'), result: submission }, 'owner');
  assert.equal(response.status, 502);
  assert.equal(writes, 1);
});

test('existing scalar values cannot be reduced and existing tables cannot be cleared', async () => {
  let writes = 0;
  const multi = structuredClone(task);
  multi.collaboration_result[0].field_values.push({ field_value: 'SECOND' });
  const client = { documents: {}, applications: { getConfig: async () => ({ data: config }) }, collaboration: {
    getTask: async () => ({ data: multi }), submitResult: async () => { writes += 1; return { code: 'success' }; },
  } };
  const handle = createViewerHandler({ client, authorize: () => true, authorizeSubmit: () => true });
  const reduced = await handle({ ...request('review.submit'), result: submission }, 'owner');
  assert.equal(reduced.status, 409); assert.equal(reduced.body.error, 'unsupported_review_reduction');
  const cleared = structuredClone(submission);
  cleared.collaboration_result[0].field_values.push('SECOND');
  cleared.collaboration_result[1].table_values = [];
  const emptyTable = await handle({ ...request('review.submit'), result: cleared }, 'owner');
  assert.equal(emptyTable.status, 409); assert.equal(emptyTable.body.error, 'unsupported_review_reduction');
  assert.equal(writes, 0);
});

test('review submission requires a type resolvable from the task or application configuration', async () => {
  let writes = 0;
  const client = { documents: {}, applications: { getConfig: async () => ({ data: { app_id: 'app-1', extract_fields: [] } }) },
    collaboration: { getTask: async () => ({ data: task }), submitResult: async () => { writes++; return { code: 'success' }; } } };
  const handle = createViewerHandler({ client, authorize: () => true, authorizeSubmit: () => true });
  const result = await handle({ ...request('review.submit'), result: submission }, 'owner');
  assert.equal(result.status, 400); assert.equal(writes, 0);
  client.applications.getConfig = async () => ({ data: { ...config, extract_fields: [
    { field_name: 'invoice_number', field_type: 'number' }, config.extract_fields[1],
  ] } });
  assert.equal((await handle({ ...request('review.submit'), result: submission }, 'owner')).status, 400);
  assert.equal(writes, 0);
});

test('review submission rejects malformed values and incompatible field shapes', async () => {
  const { client, calls } = makeClient();
  const handle = createViewerHandler({ client, authorize: () => true, authorizeSubmit: () => true });
  for (const mutate of [
    value => { value.collaboration_result[0].field_values = [{ field_value: 'INV-002' }]; },
    value => { value.collaboration_result[0].table_values = []; },
    value => { value.collaboration_result[1].field_values = []; },
    value => { value.collaboration_result[1].table_values = [[{ field_name: 'name' }]]; },
    value => { value.collaboration_result[1].table_values = [[{ field_name: 'name', field_values: ['Pencil'] }]]; },
    value => { value.collaboration_result[1].table_values = [[{ field_name: 'name', field_values: [{ field_value: 12 }] }]]; },
  ]) {
    const value = structuredClone(submission); mutate(value);
    assert.equal((await handle({ ...request('review.submit'), result: value }, 'owner')).status, 400);
  }
  assert.equal(calls.filter(call => call.path.endsWith('/collaboration/result/update')).length, 0);
  const invalidRef = { ...request('review.get'), ref: { kind: 'collaboration', id: 'a'.repeat(129) } };
  assert.equal((await handle(invalidRef, 'owner')).status, 400);
});

test('custom resolver receives review result only after explicit write authorization', async () => {
  const calls = [];
  const handle = createViewerHandler({ authorize: () => true, authorizeSubmit: () => true,
    resolve: value => { calls.push(value); return { ok: true }; } });
  const reply = await handle({ ...request('review.submit'), result: submission }, 'owner');
  assert.equal(reply.status, 200);
  assert.deepEqual(calls[0].result, submission);
  assert.equal((await handle({ ...request('review.get'), ref: { kind: 'extract', id: 'review-1' } }, 'owner')).status, 400);
});

test('concurrent submits for the same task are not sent twice', async () => {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  let writes = 0;
  const handler = createViewerHandler({ authorize: () => true, authorizeSubmit: () => true,
    resolve: async () => { writes += 1; await pending; return { ok: true }; } });
  const first = handler({ ...request('review.submit'), result: submission }, 'owner');
  await new Promise(resolve => setImmediate(resolve));
  const second = await handler({ ...request('review.submit'), result: submission }, 'owner');
  assert.equal(second.status, 409); assert.equal(writes, 1);
  release();
  assert.equal((await first).status, 200);
});
