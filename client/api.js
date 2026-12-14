// Thin wrapper around the server's JSON API.

async function request(method, url, { json, body, headers } = {}) {
  const opts = { method, headers: { ...headers } };
  if (json !== undefined) {
    opts.body = JSON.stringify(json);
    opts.headers['Content-Type'] = 'application/json';
  } else if (body !== undefined) {
    opts.body = body;
  }
  const res = await fetch(url, opts);
  if (res.status === 401 && !url.endsWith('/login')) {
    location.href = '/login.html';
    throw new Error('Not signed in');
  }
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try {
      msg = (await res.json()).error || msg;
    } catch {}
    throw new Error(msg);
  }
  if (res.status === 204) return null;
  const type = res.headers.get('content-type') || '';
  return type.includes('application/json') ? res.json() : res.text();
}

const enc = encodeURIComponent;
const P = (id) => `/api/projects/${id}`;

export const api = {
  session: () => request('GET', '/api/session'),
  logout: () => request('POST', '/api/logout'),
  templates: () => request('GET', '/api/templates'),

  listProjects: () => request('GET', '/api/projects'),
  createProject: (name, template) => request('POST', '/api/projects', { json: { name, template } }),
  importProject: (file, name) => {
    const fd = new FormData();
    fd.append('file', file);
    if (name) fd.append('name', name);
    return request('POST', '/api/projects/import', { body: fd });
  },
  getProject: (id) => request('GET', P(id)),
  updateProject: (id, patch) => request('PATCH', P(id), { json: patch }),
  deleteProject: (id) => request('DELETE', P(id)),
  duplicateProject: (id, name) => request('POST', `${P(id)}/duplicate`, { json: { name } }),

  listFiles: (id) => request('GET', `${P(id)}/files`),
  fileUrl: (id, path) => `${P(id)}/file?path=${enc(path)}`,
  readFile: async (id, path) => {
    const res = await fetch(`${P(id)}/file?path=${enc(path)}`, { cache: 'no-store' });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
    return res.text();
  },
  writeFile: (id, path, content) =>
    request('PUT', `${P(id)}/file?path=${enc(path)}`, {
      body: content,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    }),
  deletePath: (id, path) => request('DELETE', `${P(id)}/file?path=${enc(path)}`),
  createFolder: (id, path) => request('POST', `${P(id)}/folder`, { json: { path } }),
  move: (id, from, to) => request('POST', `${P(id)}/move`, { json: { from, to } }),
  upload: (id, files, dir) => {
    const fd = new FormData();
    if (dir) fd.append('dir', dir);
    for (const f of files) fd.append('files', f, f.name);
    return request('POST', `${P(id)}/upload`, { body: fd });
  },

  compile: (id, clean = false, file) => request('POST', `${P(id)}/compile`, { json: { clean, file } }),
  clearCache: (id) => request('DELETE', `${P(id)}/cache`),
  pdfUrl: (id, download = false) => `${P(id)}/output/pdf${download ? '?download=1' : `?t=${Date.now()}`}`,
  rawLog: (id) => request('GET', `${P(id)}/output/log`),
  zipUrl: (id) => `${P(id)}/download`,
  syncFromCode: (id, file, line, column) =>
    request('GET', `${P(id)}/synctex/code?file=${enc(file)}&line=${line}&column=${column}`),
  syncFromPdf: (id, page, x, y) => request('GET', `${P(id)}/synctex/pdf?page=${page}&x=${x}&y=${y}`),
};
