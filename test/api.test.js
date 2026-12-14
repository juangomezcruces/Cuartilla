import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cuartilla-test-'));
process.env.DATA_DIR = dataDir;
const { createApp } = await import('../server/app.js');

let server;
let base;

const hasLatexmk = (() => {
  try {
    execFileSync('latexmk', ['-v'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

before(async () => {
  const app = await createApp();
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', resolve);
  });
  base = `http://127.0.0.1:${server.address().port}/api`;
});

after(async () => {
  server?.close();
  await fs.rm(dataDir, { recursive: true, force: true });
});

async function call(method, url, body, headers = {}) {
  const opts = { method, headers };
  if (body !== undefined && !(body instanceof FormData) && typeof body !== 'string') {
    opts.body = JSON.stringify(body);
    opts.headers['Content-Type'] = 'application/json';
  } else if (body !== undefined) {
    opts.body = body;
  }
  const res = await fetch(base + url, opts);
  const type = res.headers.get('content-type') || '';
  const data = type.includes('json') ? await res.json() : await res.arrayBuffer();
  return { status: res.status, data, headers: res.headers };
}

test('project lifecycle and file operations', async () => {
  let r = await call('POST', '/projects', { name: 'Test paper', template: 'report' });
  assert.equal(r.status, 201);
  const id = r.data.id;
  assert.match(id, /^[a-f0-9]{16}$/);

  r = await call('GET', '/projects');
  assert.equal(r.data.length, 1);

  r = await call('GET', `/projects/${id}`);
  const paths = r.data.files.map((f) => f.path);
  assert.ok(paths.includes('main.tex'));
  assert.ok(paths.includes('chapters/introduction.tex'));

  r = await call('PUT', `/projects/${id}/file?path=notes/todo.txt`, 'hello', { 'Content-Type': 'text/plain' });
  assert.equal(r.status, 200);
  r = await call('GET', `/projects/${id}/file?path=notes/todo.txt`);
  assert.equal(Buffer.from(r.data).toString(), 'hello');

  r = await call('POST', `/projects/${id}/move`, { from: 'notes', to: 'misc/notes' });
  assert.equal(r.status, 200);
  r = await call('GET', `/projects/${id}/file?path=misc/notes/todo.txt`);
  assert.equal(r.status, 200);

  r = await call('POST', `/projects/${id}/move`, { from: 'main.tex', to: 'src/main.tex' });
  r = await call('GET', `/projects/${id}`);
  assert.equal(r.data.mainFile, 'src/main.tex', 'main file follows a rename');
  await call('POST', `/projects/${id}/move`, { from: 'src/main.tex', to: 'main.tex' });

  r = await call('DELETE', `/projects/${id}/file?path=misc`);
  assert.equal(r.status, 204);

  r = await call('GET', `/projects/${id}/file?path=../meta.json`);
  assert.equal(r.status, 400);

  r = await call('PATCH', `/projects/${id}`, { engine: 'nonsense' });
  assert.equal(r.status, 400);
  r = await call('PATCH', `/projects/${id}`, { name: 'Renamed', engine: 'xelatex' });
  assert.equal(r.data.name, 'Renamed');
  assert.equal(r.data.engine, 'xelatex');

  const fd = new FormData();
  fd.append('dir', 'figures');
  fd.append('files', new Blob([Buffer.from([0x89, 0x50, 0x4e, 0x47])]), 'plot.png');
  r = await call('POST', `/projects/${id}/upload`, fd);
  assert.deepEqual(r.data.saved, ['figures/plot.png']);

  // zip round trip
  r = await call('GET', `/projects/${id}/download`);
  assert.equal(r.status, 200);
  const zip = new Blob([r.data], { type: 'application/zip' });
  const imp = new FormData();
  imp.append('file', zip, 'Imported.zip');
  r = await call('POST', '/projects/import', imp);
  assert.equal(r.status, 201);
  assert.equal(r.data.name, 'Imported');
  assert.equal(r.data.mainFile, 'main.tex');
  const copy = await call('GET', `/projects/${r.data.id}`);
  assert.ok(copy.data.files.some((f) => f.path === 'figures/plot.png'));

  r = await call('POST', `/projects/${id}/duplicate`, { name: 'Copy' });
  assert.equal(r.status, 201);

  r = await call('DELETE', `/projects/${id}`);
  assert.equal(r.status, 204);
  r = await call('GET', `/projects/${id}`);
  assert.equal(r.status, 404);
});

test('compiles a document and reports errors', { skip: !hasLatexmk && 'latexmk not installed' }, async () => {
  let r = await call('POST', '/projects', { name: 'Compile me', template: 'article' });
  const id = r.data.id;

  r = await call('POST', `/projects/${id}/compile`, {});
  assert.equal(r.data.status, 'success', JSON.stringify(r.data.entries));
  assert.equal(r.data.pdf, true);

  r = await call('GET', `/projects/${id}/output/pdf`);
  assert.equal(r.headers.get('content-type'), 'application/pdf');
  assert.equal(Buffer.from(r.data).subarray(0, 4).toString(), '%PDF');

  r = await call('GET', `/projects/${id}/synctex/code?file=main.tex&line=20`);
  assert.ok(Array.isArray(r.data) && r.data.length > 0, 'synctex forward search finds a box');
  r = await call('GET', `/projects/${id}/synctex/pdf?page=1&x=200&y=300`);
  assert.equal(r.data?.file, 'main.tex');

  const broken = '\\documentclass{article}\n\\begin{document}\nHello \\nosuchmacro\n\\end{document}\n';
  await call('PUT', `/projects/${id}/file?path=main.tex`, broken, { 'Content-Type': 'text/plain' });
  r = await call('POST', `/projects/${id}/compile`, {});
  assert.equal(r.data.status, 'error');
  const err = r.data.entries.find((e) => e.level === 'error');
  assert.equal(err.file, 'main.tex');
  assert.equal(err.line, 3);

  // Reading files outside the project is blocked by openin_any=p.
  const snoop = '\\documentclass{article}\n\\begin{document}\n\\input{/etc/hostname}\n\\end{document}\n';
  await call('PUT', `/projects/${id}/file?path=main.tex`, snoop, { 'Content-Type': 'text/plain' });
  r = await call('POST', `/projects/${id}/compile`, {});
  assert.notEqual(r.data.status, 'success');
});

test('compiles another standalone document in the project', { skip: !hasLatexmk && 'latexmk not installed' }, async () => {
  let r = await call('POST', '/projects', { name: 'Two documents', template: 'article' });
  const id = r.data.id;
  const letter = '\\documentclass{article}\n\\title{Cover Letter}\n\\begin{document}\nDear reader.\n\\end{document}\n';
  await call('PUT', `/projects/${id}/file?path=letter.tex`, letter, { 'Content-Type': 'text/plain' });

  r = await call('POST', `/projects/${id}/compile`, { file: 'letter.tex' });
  assert.equal(r.data.status, 'success', JSON.stringify(r.data.entries));
  assert.equal(r.data.mainFile, 'letter.tex');
  assert.equal(r.data.title, 'Cover Letter');

  // The main document is unchanged and is compiled when no file is given.
  r = await call('GET', `/projects/${id}`);
  assert.equal(r.data.mainFile, 'main.tex');
  r = await call('POST', `/projects/${id}/compile`, {});
  assert.equal(r.data.mainFile, 'main.tex');

  r = await call('POST', `/projects/${id}/compile`, { file: 'refs.bib' });
  assert.equal(r.status, 400);
});
