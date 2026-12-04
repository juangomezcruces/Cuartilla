import fs from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import yauzl from 'yauzl';
import yazl from 'yazl';
import { config, ENGINES } from './config.js';
import { HttpError, cleanRelPath, resolveInside, isTextFile } from './paths.js';
import { TEMPLATES } from './templates.js';

const projectsDir = () => path.join(config.dataDir, 'projects');
const ID_RE = /^[a-f0-9]{16}$/;

export function projectDir(id) {
  if (!ID_RE.test(id)) throw new HttpError(404, 'Project not found');
  return path.join(projectsDir(), id);
}
export const filesDir = (id) => path.join(projectDir(id), 'files');
const metaPath = (id) => path.join(projectDir(id), 'meta.json');

async function exists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

function cleanName(name) {
  const n = String(name ?? '').trim().slice(0, 120);
  if (!n) throw new HttpError(400, 'Project name is required');
  return n;
}

export async function init() {
  await fs.mkdir(projectsDir(), { recursive: true });
}

export async function getMeta(id) {
  try {
    return JSON.parse(await fs.readFile(metaPath(id), 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') throw new HttpError(404, 'Project not found');
    throw err;
  }
}

async function writeMeta(meta) {
  const tmp = metaPath(meta.id) + '.tmp';
  await fs.writeFile(tmp, JSON.stringify(meta, null, 2));
  await fs.rename(tmp, metaPath(meta.id));
  return meta;
}

export async function touch(id) {
  const meta = await getMeta(id);
  meta.updated = new Date().toISOString();
  return writeMeta(meta);
}

export async function updateMeta(id, patch) {
  const meta = await getMeta(id);
  if (patch.name !== undefined) meta.name = cleanName(patch.name);
  if (patch.engine !== undefined) {
    if (!ENGINES.includes(patch.engine)) throw new HttpError(400, 'Unknown engine');
    meta.engine = patch.engine;
  }
  if (patch.mainFile !== undefined) {
    const { clean, full } = resolveInside(filesDir(id), patch.mainFile);
    if (!(await exists(full))) throw new HttpError(400, 'Main file does not exist');
    meta.mainFile = clean;
  }
  meta.updated = new Date().toISOString();
  return writeMeta(meta);
}

export async function listProjects() {
  const ids = await fs.readdir(projectsDir()).catch(() => []);
  const metas = await Promise.all(
    ids.filter((id) => ID_RE.test(id)).map((id) => getMeta(id).catch(() => null)),
  );
  return metas.filter(Boolean).sort((a, b) => b.updated.localeCompare(a.updated));
}

async function newProjectShell(name) {
  const id = crypto.randomBytes(8).toString('hex');
  await fs.mkdir(filesDir(id), { recursive: true });
  const now = new Date().toISOString();
  return { id, name: cleanName(name), created: now, updated: now, mainFile: 'main.tex', engine: 'pdflatex' };
}

export async function createProject({ name, template = 'article' }) {
  const tpl = TEMPLATES[template];
  if (!tpl) throw new HttpError(400, 'Unknown template');
  const meta = await newProjectShell(name);
  for (const [rel, content] of Object.entries(tpl.files)) {
    const full = path.join(filesDir(meta.id), rel);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, content);
  }
  return writeMeta(meta);
}

export async function duplicateProject(id, name) {
  const src = await getMeta(id);
  const meta = await newProjectShell(name || `${src.name} (copy)`);
  await fs.cp(filesDir(id), filesDir(meta.id), { recursive: true });
  meta.mainFile = src.mainFile;
  meta.engine = src.engine;
  return writeMeta(meta);
}

export async function deleteProject(id) {
  await getMeta(id);
  await fs.rm(projectDir(id), { recursive: true, force: true });
  await fs.rm(path.join(config.dataDir, 'compiles', id), { recursive: true, force: true });
}

/** Flat list of every file and folder in the project, sorted folders-first. */
export async function listFiles(id) {
  const base = filesDir(id);
  const out = [];
  async function walk(dir, prefix) {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const e of entries) {
      const rel = prefix ? `${prefix}/${e.name}` : e.name;
      if (e.isDirectory()) {
        out.push({ path: rel, type: 'dir' });
        await walk(path.join(dir, e.name), rel);
      } else if (e.isFile()) {
        const st = await fs.stat(path.join(dir, e.name));
        out.push({ path: rel, type: 'file', size: st.size, mtime: st.mtimeMs, text: isTextFile(rel) });
      }
    }
  }
  await walk(base, '');
  return out.sort((a, b) => a.path.localeCompare(b.path));
}

export async function readFile(id, rel) {
  const { full } = resolveInside(filesDir(id), rel);
  try {
    const st = await fs.stat(full);
    if (!st.isFile()) throw new HttpError(400, 'Not a file');
    return full;
  } catch (err) {
    if (err.code === 'ENOENT') throw new HttpError(404, 'File not found');
    throw err;
  }
}

export async function writeFile(id, rel, content) {
  const { clean, full } = resolveInside(filesDir(id), rel);
  await fs.mkdir(path.dirname(full), { recursive: true });
  const st = await fs.stat(full).catch(() => null);
  if (st?.isDirectory()) throw new HttpError(409, 'A folder with that name exists');
  await fs.writeFile(full, content);
  await touch(id);
  return clean;
}

export async function createFolder(id, rel) {
  const { clean, full } = resolveInside(filesDir(id), rel);
  if (await exists(full)) throw new HttpError(409, 'Already exists');
  await fs.mkdir(full, { recursive: true });
  return clean;
}

export async function movePath(id, from, to) {
  const a = resolveInside(filesDir(id), from);
  const b = resolveInside(filesDir(id), to);
  if (!(await exists(a.full))) throw new HttpError(404, 'Not found');
  if (await exists(b.full)) throw new HttpError(409, 'Destination already exists');
  if (b.clean.startsWith(a.clean + '/')) throw new HttpError(400, 'Cannot move a folder into itself');
  await fs.mkdir(path.dirname(b.full), { recursive: true });
  await fs.rename(a.full, b.full);
  const meta = await getMeta(id);
  if (meta.mainFile === a.clean) meta.mainFile = b.clean;
  else if (meta.mainFile.startsWith(a.clean + '/')) meta.mainFile = b.clean + meta.mainFile.slice(a.clean.length);
  meta.updated = new Date().toISOString();
  await writeMeta(meta);
  return b.clean;
}

export async function deletePath(id, rel) {
  const { full } = resolveInside(filesDir(id), rel);
  if (!(await exists(full))) throw new HttpError(404, 'Not found');
  await fs.rm(full, { recursive: true, force: true });
  await touch(id);
}

/** Pick the most likely main document from a list of relative paths. */
export async function guessMainFile(id) {
  const files = (await listFiles(id)).filter((f) => f.type === 'file' && f.path.endsWith('.tex'));
  const withClass = [];
  for (const f of files) {
    const text = await fs.readFile(path.join(filesDir(id), f.path), 'utf8').catch(() => '');
    if (/^[^%\n]*\\documentclass/m.test(text)) withClass.push(f.path);
  }
  const pool = withClass.length ? withClass : files.map((f) => f.path);
  const byDepth = (a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b);
  return pool.find((p) => /(^|\/)main\.tex$/.test(p)) || pool.sort(byDepth)[0] || 'main.tex';
}

function openZip(file) {
  return new Promise((resolve, reject) =>
    yauzl.open(file, { lazyEntries: true, autoClose: false, decodeStrings: true, strictFileNames: false }, (e, z) =>
      e ? reject(e) : resolve(z),
    ),
  );
}

/** Extract a zip into a directory, enforcing size/file limits and path safety. */
async function extractZip(zipFile, dest) {
  const zip = await openZip(zipFile);
  const MAX_FILES = 5000;
  const MAX_BYTES = 500 * 1024 * 1024;
  let count = 0;
  let total = 0;
  const entries = [];
  await new Promise((resolve, reject) => {
    zip.on('entry', (e) => {
      entries.push(e);
      zip.readEntry();
    });
    zip.on('end', resolve);
    zip.on('error', reject);
    zip.readEntry();
  });
  // Strip a single shared top-level folder (common when zipping a directory).
  const names = entries.map((e) => e.fileName.replace(/\\/g, '/')).filter((n) => !n.startsWith('__MACOSX/'));
  const firstSeg = names[0]?.split('/')[0];
  const strip = firstSeg && names.every((n) => n.startsWith(firstSeg + '/')) ? firstSeg.length + 1 : 0;

  for (const entry of entries) {
    const name = entry.fileName.replace(/\\/g, '/');
    if (name.startsWith('__MACOSX/') || name.endsWith('.DS_Store')) continue;
    const rel = name.slice(strip);
    if (!rel) continue;
    if (++count > MAX_FILES) throw new HttpError(400, 'Zip has too many files');
    total += entry.uncompressedSize;
    if (total > MAX_BYTES) throw new HttpError(400, 'Zip is too large when extracted');
    if (rel.endsWith('/')) {
      const { full } = resolveInside(dest, rel);
      await fs.mkdir(full, { recursive: true });
      continue;
    }
    const { full } = resolveInside(dest, rel);
    await fs.mkdir(path.dirname(full), { recursive: true });
    const stream = await new Promise((res, rej) => zip.openReadStream(entry, (e, s) => (e ? rej(e) : res(s))));
    await pipeline(stream, createWriteStream(full));
  }
  zip.close();
}

export async function importZip(name, zipFile) {
  const meta = await newProjectShell(name);
  try {
    await extractZip(zipFile, filesDir(meta.id));
  } catch (err) {
    await fs.rm(projectDir(meta.id), { recursive: true, force: true });
    if (err instanceof HttpError) throw err;
    throw new HttpError(400, `Could not read zip: ${err.message}`);
  }
  meta.mainFile = await guessMainFile(meta.id);
  return writeMeta(meta);
}

/** Stream the project's source files as a zip. */
export async function exportZip(id, res) {
  const meta = await getMeta(id);
  const files = await listFiles(id);
  const zip = new yazl.ZipFile();
  for (const f of files) {
    if (f.type === 'file') zip.addFile(path.join(filesDir(id), f.path), f.path);
    else zip.addEmptyDirectory(f.path);
  }
  zip.end();
  const safe = meta.name.replace(/[^\w\- ]+/g, '').trim() || 'project';
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${safe}.zip"`);
  await pipeline(zip.outputStream, res);
}

export { cleanRelPath };
