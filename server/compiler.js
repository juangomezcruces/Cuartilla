import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { config } from './config.js';
import { filesDir, getMeta } from './projects.js';
import { parseLog, parseBlg } from './logParser.js';
import { HttpError, cleanRelPath } from './paths.js';
import { findTool, texPath, INSTALL_HELP } from './tex.js';
import { extractTitle } from './title.js';

const compileRoot = (id) => path.join(config.dataDir, 'compiles', id);
const outputRoot = (id) => path.join(config.dataDir, 'output', id);
const MANIFEST = '.cuartilla-manifest.json';

const ENGINE_FLAG = { pdflatex: '-pdf', xelatex: '-pdfxe', lualatex: '-pdflua' };

// One compile at a time per project; later requests wait for the running one.
const locks = new Map();
function withLock(id, fn) {
  const prev = locks.get(id) || Promise.resolve();
  const next = prev.catch(() => {}).then(fn);
  locks.set(id, next);
  next.finally(() => {
    if (locks.get(id) === next) locks.delete(id);
  }).catch(() => {});
  return next;
}

/**
 * Mirror the project's source files into the compile directory, keeping auxiliary
 * files (.aux, .bbl, ...) from previous runs so incremental compiles are fast.
 */
async function syncSources(id, dest) {
  const src = filesDir(id);
  await fs.mkdir(dest, { recursive: true });
  const prev = new Set(JSON.parse(await fs.readFile(path.join(dest, MANIFEST), 'utf8').catch(() => '[]')));
  const current = [];

  async function walk(dir, rel) {
    for (const e of await fs.readdir(dir, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      const from = path.join(dir, e.name);
      const to = path.join(dest, r);
      if (e.isDirectory()) {
        await fs.mkdir(to, { recursive: true });
        await walk(from, r);
      } else if (e.isFile()) {
        current.push(r);
        const [a, b] = await Promise.all([fs.stat(from), fs.stat(to).catch(() => null)]);
        if (!b || a.size !== b.size || a.mtimeMs > b.mtimeMs) {
          await fs.copyFile(from, to);
          await fs.utimes(to, a.atime, a.mtime);
        }
      }
    }
  }
  await walk(src, '');

  const keep = new Set(current);
  for (const r of prev) {
    if (!keep.has(r)) await fs.rm(path.join(dest, r), { force: true });
  }
  await fs.writeFile(path.join(dest, MANIFEST), JSON.stringify(current));
}

function run(cmd, args, { cwd, env, timeoutMs }) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    const cap = (d) => {
      if (out.length < 2_000_000) out += d.toString();
    };
    child.stdout.on('data', cap);
    child.stderr.on('data', cap);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    }, timeoutMs);
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ code: -1, output: out + `\n${err.message}`, timedOut });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, output: out, timedOut });
    });
  });
}

/**
 * Compile the project's main document, or `file` when another standalone document in the
 * project should be compiled instead.
 */
export async function compile(id, { clean = false, file } = {}) {
  return withLock(id, async () => {
    const meta = await getMeta(id);
    const work = compileRoot(id);
    const out = outputRoot(id);
    if (clean) await fs.rm(work, { recursive: true, force: true });
    await syncSources(id, work);

    const mainRel = file ? cleanRelPath(file) : meta.mainFile;
    if (file && !/\.tex$/i.test(mainRel)) throw new HttpError(400, `"${mainRel}" is not a .tex document.`);
    const mainFull = path.join(work, mainRel);
    if (!(await fs.stat(mainFull).catch(() => null))) {
      throw new HttpError(400, `Main file "${mainRel}" not found. Choose a main document in the file menu.`);
    }
    const mainDir = path.posix.dirname(mainRel) === '.' ? '' : path.posix.dirname(mainRel);
    const base = path.posix.basename(mainRel).replace(/\.[^.]+$/, '');
    const jobDir = path.join(work, mainDir);

    const args = [
      ENGINE_FLAG[meta.engine] || '-pdf',
      '-f',
      '-g',
      '-cd',
      '-interaction=nonstopmode',
      '-file-line-error',
      '-synctex=1',
      config.shellEscape ? '-shell-escape' : '-no-shell-escape',
    ];
    // A project .latexmkrc is Perl code; only honour it when the instance is trusted.
    if (!config.shellEscape) args.push('-norc');
    args.push(path.posix.basename(mainRel));

    const env = {
      // Windows programs (MiKTeX in particular) need a few system variables to start.
      ...(process.platform === 'win32'
        ? Object.fromEntries(
            ['SystemRoot', 'SystemDrive', 'TEMP', 'TMP', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'PATHEXT', 'ComSpec', 'ProgramData']
              .filter((k) => process.env[k])
              .map((k) => [k, process.env[k]]),
          )
        : {}),
      PATH: texPath(),
      HOME: work,
      LANG: 'C.UTF-8',
      max_print_line: '10000',
      error_line: '254',
      half_error_line: '238',
      // Stop documents reading/writing files outside the compile directory.
      openin_any: config.shellEscape ? 'a' : 'p',
      openout_any: 'p',
      TEXMFVAR: path.join(config.dataDir, 'cache', 'texmf-var'),
      XDG_CACHE_HOME: path.join(config.dataDir, 'cache'),
      SOURCE_DATE_EPOCH: undefined,
    };
    for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];

    const latexmk = findTool('latexmk');
    if (!latexmk) return missingTex(id, meta);

    const started = Date.now();
    const result = await run(latexmk, args, { cwd: jobDir, env, timeoutMs: config.compileTimeoutMs });
    const duration = Date.now() - started;

    const pdfPath = path.join(jobDir, `${base}.pdf`);
    const logText = await fs.readFile(path.join(jobDir, `${base}.log`), 'utf8').catch(() => '');
    const blgText = await fs.readFile(path.join(jobDir, `${base}.blg`), 'utf8').catch(() => '');
    const parseOpts = { compileDir: work, mainDir };
    const entries = [...parseLog(logText, parseOpts), ...parseBlg(blgText, parseOpts)];

    const pdfStat = await fs.stat(pdfPath).catch(() => null);
    const freshPdf = pdfStat && pdfStat.mtimeMs >= started - 1000;

    await fs.rm(out, { recursive: true, force: true });
    await fs.mkdir(out, { recursive: true });
    if (freshPdf) {
      await fs.copyFile(pdfPath, path.join(out, 'output.pdf'));
      await fs.copyFile(path.join(jobDir, `${base}.synctex.gz`), path.join(out, 'output.synctex.gz')).catch(() => {});
    }
    await fs.writeFile(path.join(out, 'output.log'), logText);
    await fs.writeFile(path.join(out, 'latexmk.txt'), result.output);

    const errors = entries.filter((e) => e.level === 'error').length;
    let status;
    if (result.timedOut) status = 'timeout';
    else if (!freshPdf) status = 'failure';
    else if (errors) status = 'error';
    else status = 'success';

    if (status === 'failure' && !entries.length) {
      const tail = result.output.trim().split('\n').slice(-15).join('\n');
      entries.push({ level: 'error', file: null, line: null, message: 'Compilation produced no PDF.', context: tail });
    }
    if (status === 'timeout') {
      entries.unshift({
        level: 'error',
        file: null,
        line: null,
        message: `Compilation timed out after ${Math.round(config.compileTimeoutMs / 1000)} s and was stopped.`,
      });
    }

    const summary = {
      status,
      duration,
      engine: meta.engine,
      mainFile: mainRel,
      // The PDF is downloaded under the document's title, as it was when compiled.
      title: extractTitle(await fs.readFile(mainFull, 'utf8').catch(() => '')),
      pdf: Boolean(freshPdf),
      builtAt: new Date().toISOString(),
      entries,
      counts: {
        errors: entries.filter((e) => e.level === 'error').length,
        warnings: entries.filter((e) => e.level === 'warning').length,
        typesetting: entries.filter((e) => e.level === 'typesetting').length,
      },
    };
    await fs.writeFile(path.join(out, 'result.json'), JSON.stringify(summary));
    return summary;
  });
}

async function missingTex(id, meta) {
  const summary = {
    status: 'failure',
    duration: 0,
    engine: meta.engine,
    mainFile: meta.mainFile,
    pdf: false,
    builtAt: new Date().toISOString(),
    entries: [{ level: 'error', file: null, line: null, message: 'LaTeX is not installed (latexmk was not found).', context: INSTALL_HELP }],
    counts: { errors: 1, warnings: 0, typesetting: 0 },
  };
  const out = outputRoot(id);
  await fs.rm(out, { recursive: true, force: true });
  await fs.mkdir(out, { recursive: true });
  await fs.writeFile(path.join(out, 'result.json'), JSON.stringify(summary));
  return summary;
}

export async function lastResult(id) {
  try {
    return JSON.parse(await fs.readFile(path.join(outputRoot(id), 'result.json'), 'utf8'));
  } catch {
    return null;
  }
}

export function outputFile(id, name) {
  const allowed = { pdf: 'output.pdf', log: 'output.log', latexmk: 'latexmk.txt' };
  if (!allowed[name]) throw new HttpError(404, 'Not found');
  return path.join(outputRoot(id), allowed[name]);
}

export async function clearCache(id) {
  await fs.rm(compileRoot(id), { recursive: true, force: true });
}

// ---------- SyncTeX ----------

function parseSynctex(output) {
  const records = [];
  let cur = null;
  for (const line of output.split('\n')) {
    const m = /^(\w+):(.*)$/.exec(line.trim());
    if (!m) continue;
    const [, k, v] = m;
    if (k === 'Output' || (k === 'Page' && cur && 'Page' in cur)) {
      if (cur) records.push(cur);
      cur = {};
    }
    cur ??= {};
    cur[k] = v;
  }
  if (cur) records.push(cur);
  return records;
}

/** Source position -> PDF boxes. */
export async function syncFromCode(id, file, line, column = 0) {
  const work = compileRoot(id);
  const pdf = path.join(outputRoot(id), 'output.pdf');
  const input = path.join(work, file);
  // Not every line produces output (blank lines, comments, errors), so walk back a little.
  for (let l = line; l >= Math.max(1, line - 20); l--) {
    const synctex = findTool('synctex');
    if (!synctex) return [];
    const res = await run(synctex, ['view', '-i', `${l}:${l === line ? column : 0}:${input}`, '-o', pdf], {
      cwd: work,
      env: { PATH: texPath() },
      timeoutMs: 10000,
    });
    const boxes = parseSynctex(res.output)
      .filter((r) => r.Page)
      .map((r) => ({
        page: Number(r.Page),
        h: Number(r.h),
        v: Number(r.v),
        width: Number(r.W),
        height: Number(r.H),
      }));
    if (boxes.length) return boxes;
  }
  return [];
}

/** PDF position (page, x/y in PDF points from top-left) -> source file + line. */
export async function syncFromPdf(id, page, x, y) {
  const work = compileRoot(id);
  const pdf = path.join(outputRoot(id), 'output.pdf');
  const synctex = findTool('synctex');
  if (!synctex) return null;
  const res = await run(synctex, ['edit', '-o', `${page}:${x}:${y}:${pdf}`], {
    cwd: work,
    env: { PATH: texPath() },
    timeoutMs: 10000,
  });
  const rec = parseSynctex(res.output).find((r) => r.Input);
  if (!rec) return null;
  let input = rec.Input.trim();
  // Inputs look like /data/compiles/<id>/./chapters/intro.tex
  input = path.normalize(input);
  const rel = path.relative(work, input);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return { file: rel.split(path.sep).join('/'), line: Number(rec.Line), column: Math.max(0, Number(rec.Column) || 0) };
}
