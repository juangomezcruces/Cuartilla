import express from 'express';
import fs from 'node:fs/promises';
import path from 'node:path';
import multer from 'multer';
import { config } from './config.js';
import * as projects from './projects.js';
import * as compiler from './compiler.js';
import { TEMPLATES } from './templates.js';
import { HttpError, cleanRelPath, isTextFile, resolveInside } from './paths.js';
import { authEnabled, isAuthed, login, logout, requireAuth } from './auth.js';
import { contentDisposition, pdfFileName } from './title.js';

export async function createApp() {
  await projects.init();
  const tmpDir = path.join(config.dataDir, 'tmp');
  await fs.mkdir(tmpDir, { recursive: true });

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', process.env.TRUST_PROXY === 'true');

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });

  const json = express.json({ limit: '1mb' });
  const upload = multer({
    dest: tmpDir,
    limits: { fileSize: config.maxUploadMb * 1024 * 1024, files: 200 },
  });
  // Multer reports original names as latin1; recover UTF-8.
  const fixName = (n) => Buffer.from(n, 'latin1').toString('utf8');
  const cleanupUploads = (req) =>
    Promise.all((req.files || (req.file ? [req.file] : [])).map((f) => fs.rm(f.path, { force: true })));

  // ---------- public ----------
  app.get('/api/session', (req, res) => res.json({ authEnabled: authEnabled(), authed: isAuthed(req) }));
  app.post('/api/login', json, login);
  app.post('/api/logout', logout);
  app.get('/healthz', (_req, res) => res.json({ ok: true }));
  app.get('/login.html', (_req, res) => res.sendFile(path.join(config.publicDir, 'login.html')));
  for (const f of ['styles.css', 'favicon.svg', 'favicon.ico', 'favicon-32.png', 'apple-touch-icon.png']) {
    app.get(`/${f}`, (_req, res) => res.sendFile(path.join(config.publicDir, f)));
  }

  // ---------- everything below requires a session when a password is set ----------
  app.use(requireAuth);
  app.use(express.static(config.publicDir, { index: 'index.html', maxAge: 0 }));

  const api = express.Router();

  api.get('/templates', (_req, res) =>
    res.json(Object.entries(TEMPLATES).map(([id, t]) => ({ id, label: t.label, description: t.description }))),
  );

  api.get('/projects', async (_req, res) => res.json(await projects.listProjects()));

  api.post('/projects', json, async (req, res) => {
    res.status(201).json(await projects.createProject(req.body || {}));
  });

  api.post('/projects/import', upload.single('file'), async (req, res) => {
    try {
      if (!req.file) throw new HttpError(400, 'No zip file uploaded');
      const name = req.body?.name || fixName(req.file.originalname).replace(/\.zip$/i, '') || 'Imported project';
      res.status(201).json(await projects.importZip(name, req.file.path));
    } finally {
      await cleanupUploads(req);
    }
  });

  const pid = (req) => {
    projects.projectDir(req.params.id); // validates the id
    return req.params.id;
  };

  api.get('/projects/:id', async (req, res) => {
    const id = pid(req);
    const [meta, files, result] = await Promise.all([
      projects.getMeta(id),
      projects.listFiles(id),
      compiler.lastResult(id),
    ]);
    res.json({ ...meta, files, lastCompile: result });
  });

  api.patch('/projects/:id', json, async (req, res) => {
    res.json(await projects.updateMeta(pid(req), req.body || {}));
  });

  api.delete('/projects/:id', async (req, res) => {
    await projects.deleteProject(pid(req));
    res.status(204).end();
  });

  api.post('/projects/:id/duplicate', json, async (req, res) => {
    res.status(201).json(await projects.duplicateProject(pid(req), req.body?.name));
  });

  api.get('/projects/:id/files', async (req, res) => res.json(await projects.listFiles(pid(req))));

  api.get('/projects/:id/file', async (req, res) => {
    const id = pid(req);
    const rel = cleanRelPath(String(req.query.path ?? ''));
    const full = await projects.readFile(id, rel);
    // User files are untrusted: never let the browser execute them in our origin.
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox");
    res.setHeader('Cache-Control', 'no-store');
    if (isTextFile(rel)) res.type('text/plain; charset=utf-8');
    res.sendFile(full, { dotfiles: 'allow' });
  });

  api.put(
    '/projects/:id/file',
    express.raw({ type: () => true, limit: `${config.maxUploadMb}mb` }),
    async (req, res) => {
      const id = pid(req);
      const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const saved = await projects.writeFile(id, String(req.query.path ?? ''), body);
      res.json({ path: saved });
    },
  );

  api.delete('/projects/:id/file', async (req, res) => {
    await projects.deletePath(pid(req), String(req.query.path ?? ''));
    res.status(204).end();
  });

  api.post('/projects/:id/folder', json, async (req, res) => {
    res.status(201).json({ path: await projects.createFolder(pid(req), req.body?.path) });
  });

  api.post('/projects/:id/move', json, async (req, res) => {
    res.json({ path: await projects.movePath(pid(req), req.body?.from, req.body?.to) });
  });

  api.post('/projects/:id/upload', upload.array('files'), async (req, res) => {
    const id = pid(req);
    try {
      const dir = req.body?.dir ? cleanRelPath(req.body.dir) : '';
      const saved = [];
      for (const f of req.files || []) {
        const name = path.posix.basename(fixName(f.originalname).replace(/\\/g, '/'));
        const rel = cleanRelPath(dir ? `${dir}/${name}` : name);
        const { full } = resolveInside(projects.filesDir(id), rel);
        await fs.mkdir(path.dirname(full), { recursive: true });
        await fs.copyFile(f.path, full);
        saved.push(rel);
      }
      await projects.touch(id);
      res.status(201).json({ saved });
    } finally {
      await cleanupUploads(req);
    }
  });

  api.post('/projects/:id/compile', json, async (req, res) => {
    const file = typeof req.body?.file === 'string' ? req.body.file : undefined;
    res.json(await compiler.compile(pid(req), { clean: Boolean(req.body?.clean), file }));
  });

  api.delete('/projects/:id/cache', async (req, res) => {
    await compiler.clearCache(pid(req));
    res.status(204).end();
  });

  api.get('/projects/:id/output/:name', async (req, res) => {
    const id = pid(req);
    const meta = await projects.getMeta(id);
    const file = compiler.outputFile(id, req.params.name);
    try {
      await fs.access(file);
    } catch {
      throw new HttpError(404, 'Nothing compiled yet');
    }
    res.setHeader('Cache-Control', 'no-store');
    if (req.params.name === 'pdf') {
      res.type('application/pdf');
      const name = pdfFileName((await compiler.lastResult(id))?.title, meta.name);
      res.setHeader('Content-Disposition', contentDisposition(req.query.download ? 'attachment' : 'inline', `${name}.pdf`));
    } else {
      res.type('text/plain; charset=utf-8');
    }
    res.sendFile(file);
  });

  api.get('/projects/:id/download', async (req, res) => {
    await projects.exportZip(pid(req), res);
  });

  api.get('/projects/:id/synctex/code', async (req, res) => {
    const id = pid(req);
    const file = cleanRelPath(String(req.query.file ?? ''));
    const line = Math.max(1, Number.parseInt(req.query.line, 10) || 1);
    const column = Math.max(0, Number.parseInt(req.query.column, 10) || 0);
    res.json(await compiler.syncFromCode(id, file, line, column));
  });

  api.get('/projects/:id/synctex/pdf', async (req, res) => {
    const id = pid(req);
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const x = Number(req.query.x) || 0;
    const y = Number(req.query.y) || 0;
    res.json(await compiler.syncFromPdf(id, page, x, y));
  });

  app.use('/api', api);

  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    let status = err.status || err.statusCode || 500;
    let message = err.message || 'Server error';
    if (err.code === 'LIMIT_FILE_SIZE') {
      status = 413;
      message = `File is larger than ${config.maxUploadMb} MB`;
    }
    if (status >= 500) console.error(err);
    if (res.headersSent) return res.end();
    res.status(status).json({ error: status >= 500 ? 'Server error' : message });
  });

  return app;
}

