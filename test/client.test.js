import assert from 'node:assert/strict';
import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { AdpClient, AdpError, createViewerHandler, normalizeViewerResult } from '../src/client.js';

test('groups cover all catalog operations and preserve the OpenAPI request shape', async () => {
  const requests = [];
  const client = new AdpClient({
    apiKey: 'test',
    region: 'global',
    fetchImpl: async (url, init) => {
      requests.push({ url, init });
      return Response.json({ code: 'success', data: { retained: true } });
    },
  });
  assert.equal(
    [client.documents, client.applications, client.webhooks, client.account, client.files, client.collaboration]
      .reduce((count, group) => count + Object.keys(group).length, 0),
    36,
  );
  await client.applications.list({ ai_function: 1425, 'sort[]': ['-updated_at', 'app_name'] });
  assert.equal(requests[0].url.origin, 'https://adp-global.laiye.com');
  assert.equal(requests[0].url.pathname, '/open/agentic_doc_processor/laiye/v1/app-list');
  assert.deepEqual(requests[0].url.searchParams.getAll('sort[]'), ['-updated_at', 'app_name']);
  assert.equal(requests[0].init.headers['X-API-KEY'], 'test');
  assert.equal(requests[0].init.redirect, 'manual');
  await client.documents.getExtract('sample/id');
  assert.match(requests[1].url.pathname, /query\/task\/sample%2Fid$/);
  const body = { app_id: 'fast', file_base64: 'YQ==', enable_highlight: false };
  const result = await client.documents.extract(body);
  assert.deepEqual(JSON.parse(requests[2].init.body), body);
  assert.equal(result.data.retained, true);
});

test('gets and submits a collaboration task using the document tenant and JSON body', async () => {
  const requests = [];
  const client = new AdpClient({
    apiKey: 'test', tenant: 'test-tenant',
    fetchImpl: async (url, init) => {
      requests.push({ url, init });
      const data = init.method === 'GET' ? { task_state: 2 } : { file_status: 4 };
      return Response.json({ code: 'success', data });
    },
  });
  assert.equal((await client.collaboration.getTask('review-1')).data.task_state, 2);
  const body = {
    file_task_id: 'review-1',
    collaboration_result: [{
      field_name: 'invoice_number', field_type: 'string', field_values: ['INV-002'],
    }],
  };
  assert.equal((await client.collaboration.submitResult(body)).data.file_status, 4);
  const prefix = '/open/agentic_doc_processor/test-tenant/v1';
  assert.equal(requests[0].url.pathname, prefix + '/collaboration/task/review-1');
  assert.equal(requests[0].init.method, 'GET');
  assert.equal(requests[0].init.body, undefined);
  assert.equal(requests[1].url.pathname, prefix + '/collaboration/result/update');
  assert.equal(requests[1].init.method, 'POST');
  assert.deepEqual(JSON.parse(requests[1].init.body), body);
});

test('standalone upload sends multipart files and keeps the engine route outside the document tenant', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'adp-sdk-upload-'));
  const path = join(directory, '扫描件.PDF');
  const contents = Uint8Array.of(0, 13, 10, 127, 255);
  await writeFile(path, contents);
  t.after(async () => {
    await unlink(path);
    await rmdir(directory);
  });

  const forms = [];
  const data = { id: 'file-1', download_url: 'https://files.example.com/file-1' };
  const client = new AdpClient({
    apiKey: 'test', region: 'global', tenant: 'custom-tenant',
    fetchImpl: async (url, init) => {
      assert.equal(url.href, 'https://adp-global.laiye.com/open/agentic_engine/laiye/files/upload');
      assert.equal(init.headers['X-API-KEY'], 'test');
      assert.equal(init.redirect, 'manual');
      const request = new Request(url, init);
      assert.equal(request.method, 'POST');
      assert.match(request.headers.get('Content-Type'), /^multipart\/form-data; boundary=/);
      forms.push(await request.formData());
      return Response.json({ code: forms.length === 1 ? 200 : 'success', data });
    },
  });

  const result = await client.files.upload({
    chunk: path, application_id: 'workflow-1', sharing_scope: 'user',
  });
  assert.deepEqual(result, { code: 200, data });
  assert.deepEqual([...forms[0].keys()], ['chunk', 'application_id', 'sharing_scope']);
  assert.equal(forms[0].get('application_id'), 'workflow-1');
  assert.equal(forms[0].get('sharing_scope'), 'user');
  const uploadedPath = forms[0].get('chunk');
  assert.equal(uploadedPath.name, '扫描件.PDF');
  assert.equal(uploadedPath.type, 'application/pdf');
  assert.deepEqual(new Uint8Array(await uploadedPath.arrayBuffer()), contents);

  const blobResult = await client.request('uploadDocFlowFile', { body: {
    chunk: new Blob([contents]), fileName: 'invoice.pdf',
  } });
  assert.deepEqual(blobResult, { code: 'success', data });
  assert.deepEqual([...forms[1].keys()], ['chunk']);
  const uploadedBlob = forms[1].get('chunk');
  assert.equal(uploadedBlob.name, 'invoice.pdf');
  assert.equal(uploadedBlob.type, 'application/pdf');
  assert.deepEqual(new Uint8Array(await uploadedBlob.arrayBuffer()), contents);

  const typedFile = new File([contents], 'invoice.pdf', { type: 'application/octet-stream' });
  await client.files.upload({ chunk: typedFile });
  assert.equal(forms[2].get('chunk').name, 'invoice.pdf');
  assert.equal(forms[2].get('chunk').type, 'application/octet-stream');

  await client.files.upload({ chunk: path, contentType: 'application/octet-stream' });
  assert.equal(forms[3].get('chunk').type, 'application/octet-stream');

  await assert.rejects(client.files.upload({}), { name: 'TypeError' });
  await assert.rejects(client.files.upload({ chunk: path, application_id: 1 }), { message: /application_id/ });
  await assert.rejects(client.files.upload({ chunk: path, sharing_scope: 'unknown' }), { message: /sharing_scope/ });
  assert.equal(forms.length, 4);
});

test('document processing keeps its existing business-code handling', async () => {
  const client = new AdpClient({
    apiKey: 'test',
    fetchImpl: async () => Response.json({ code: 200 }),
  });
  await assert.rejects(client.documents.extract({}), error => error instanceof AdpError && error.code === 200);
});

test('a business error retains the original response and never resubmits a POST', async () => {
  let count = 0;
  const client = new AdpClient({
    apiKey: 'test',
    fetchImpl: async () => {
      count++;
      return Response.json({ code: 'not_enough', message: 'insufficient', tips: 'check credits' }, {
        headers: { 'X-Request-ID': 'req1' },
      });
    },
  });
  await assert.rejects(
    client.documents.extractDirect({}),
    error => error instanceof AdpError && error.status === 200 && error.code === 'not_enough' &&
      error.response.tips === 'check credits' && error.requestId === 'req1',
  );
  assert.equal(count, 1);
});

test('the viewer dispatches only supported actions after authorization', async () => {
  const handle = createViewerHandler({
    authorize: (principal, ref) => principal === ref.id,
    resolve: () => ({ schemaVersion: 1, fields: [] }),
  });
  const request = { version: 1, action: 'viewer.result', ref: { kind: 'extract', id: 'owner' } };
  assert.equal((await handle(request)).status, 401);
  assert.equal((await handle({ ...request, action: 'applications.list' }, 'owner')).status, 400);
  assert.equal((await handle(request, 'other')).status, 404);
  assert.equal((await handle(request, 'owner')).body.schemaVersion, 1);
});

test('the viewer reads the existing task and maps its positions only on a matching image', async () => {
  const ref = { kind: 'extract', id: 'task-1' };
  const request = { version: 1, action: 'viewer.result', ref };
  let state = 2;
  const client = { documents: { getExtract: async id => {
    assert.equal(id, ref.id);
    return { data: { status: state, extraction_result: [{
      field_name: '发票号码',
      field_values: [{
        field_value: '00012',
        references: [{ page_no: 1, points: [{ x: 25, y: 10 }, { x: 60, y: 10 }, { x: 60, y: 20 }] }],
      }],
    }] } };
  } } };
  const handle = createViewerHandler({
    client,
    authorize: principal => principal === 'owner',
    preview: () => ({ url: '/adp-sdk?asset=1', mime: 'image/jpeg', width: 100, height: 100 }),
  });
  assert.equal((await handle(request, 'owner')).status, 409);
  assert.equal((await handle({ ...request, action: 'task.status' }, 'owner')).body.state, 'pending');
  state = 4;
  const result = await handle(request, 'owner');
  assert.equal(result.status, 200);
  assert.equal(result.body.preview.url, '/adp-sdk?asset=1');
  assert.equal(result.body.fields[0].values[0].text, '00012');
  assert.deepEqual(result.body.fields[0].values[0].sources[0].polygon,
    [[0.25, 0.1], [0.6, 0.1], [0.6, 0.2]]);
});

test('picture blocks use only host-mapped authorized same-origin assets', async () => {
  const response = { data: { status: 4, doc_recognize_result: [{ page_num: 1,
    document_content: '<img src="https://upstream.invalid/private-image?x=1&amp;y=2"> ![other](https://upstream.invalid/other-image) ![outside](https://untrusted.invalid/unrelated)',
    document_details: [
    { type: 'Picture', text: 'https://upstream.invalid/private-image?x=1&y=2', position: [{ points: [] }] },
    { type: 'Text', text: 'https://example.com/normal-link' },
    { type: 'Picture', text: 'https://upstream.invalid/other-image' },
    { type: 'img', text: '扫描件中的图片描述' },
  ] }, { page_num: 2, document_content: '![other page](https://upstream.invalid/private-image?x=1&amp;y=2)', document_details: [] }] } };
  const bare = normalizeViewerResult('parse', response);
  assert.equal(bare.pages[0].blocks[0].kind, 'image');
  assert.equal(bare.pages[0].blocks[0].markdown, '');
  assert.equal(bare.pages[0].blocks[0].image, undefined);
  assert.ok(!JSON.stringify(bare.pages[0].blocks[0]).includes('upstream.invalid'));
  assert.equal(bare.pages[0].imageMap, undefined);
  assert.equal(bare.pages[0].blocks[1].markdown, 'https://example.com/normal-link');
  assert.equal(bare.pages[0].blocks[3].markdown, '扫描件中的图片描述');
  for (const path of ['//untrusted.invalid/image', '/\\untrusted.invalid', '/\nheader', 'javascript:alert(1)']) {
    const rejected = normalizeViewerResult('parse', response, undefined, () => path);
    assert.equal(rejected.pages[0].blocks[0].image, undefined);
  }
  const invalidSource = { data: { doc_recognize_result: [{ page_num: 1,
    document_content: '![x](javascript:alert(1))', document_details: [{ type: 'Picture', text: 'javascript:alert(1)' }],
  }] } };
  assert.equal(normalizeViewerResult('parse', invalidSource, undefined, () => '/images/safe').pages[0].imageMap, undefined);

  const seen = [];
  const handler = createViewerHandler({
    client: { documents: { getParse: async () => response } },
    authorize: principal => principal === 'owner',
    imageUrl: context => {
      seen.push(context);
      return context.index === 0 ? '/assets/task-1/picture-0' : 'https://untrusted.invalid/image';
    },
  });
  const request = { version: 1, action: 'viewer.result', ref: { kind: 'parse', id: 'task-1' } };
  assert.equal((await handler(request, 'other')).status, 404);
  assert.equal(seen.length, 0);
  const reply = await handler(request, 'owner');
  assert.equal(reply.status, 200);
  assert.deepEqual(reply.body.pages[0].blocks[0].image, { url: '/assets/task-1/picture-0', alt: '图片' });
  assert.equal(reply.body.pages[0].blocks[2].kind, 'image');
  assert.equal(reply.body.pages[0].blocks[2].image, undefined);
  assert.deepEqual(reply.body.pages[0].imageMap, {
    'https://upstream.invalid/private-image?x=1&y=2': '/assets/task-1/picture-0',
  });
  assert.equal(reply.body.pages[1].imageMap, undefined);
  assert.equal(seen[0].principal, 'owner');
  assert.equal(seen[0].ref.id, 'task-1');
  assert.equal(seen[0].sourceUrl, 'https://upstream.invalid/private-image?x=1&y=2');
  assert.ok(!JSON.stringify(reply.body.pages[0].blocks[0]).includes('upstream.invalid'));
});
