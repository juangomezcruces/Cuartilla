import path from 'node:path';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/**
 * Normalise a user-supplied project-relative path ("chapters/intro.tex").
 * Rejects absolute paths, "..", empty segments, NUL bytes and hidden dot-files at the root
 * of special meaning. Returns a POSIX-style relative path.
 */
export function cleanRelPath(input) {
  if (typeof input !== 'string') throw new HttpError(400, 'Path must be a string');
  const p = input.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
  if (!p) throw new HttpError(400, 'Path is empty');
  if (p.length > 512) throw new HttpError(400, 'Path is too long');
  if (p.includes('\0')) throw new HttpError(400, 'Invalid path');
  const parts = p.split('/');
  for (const part of parts) {
    if (!part || part === '.' || part === '..') throw new HttpError(400, 'Invalid path');
    if (/[<>:"|?*\x00-\x1f]/.test(part)) throw new HttpError(400, `Invalid character in "${part}"`);
  }
  if (parts[0] === '.cuartilla') throw new HttpError(400, 'Reserved path');
  return parts.join('/');
}

/** Resolve a clean relative path inside base, guaranteeing the result stays inside base. */
export function resolveInside(base, rel) {
  const clean = cleanRelPath(rel);
  const full = path.resolve(base, clean);
  const baseResolved = path.resolve(base);
  if (full !== baseResolved && !full.startsWith(baseResolved + path.sep)) {
    throw new HttpError(400, 'Path escapes project');
  }
  return { clean, full };
}

const TEXT_EXT = new Set([
  'tex', 'bib', 'cls', 'sty', 'bst', 'bbx', 'cbx', 'lbx', 'dtx', 'ins', 'ltx', 'def', 'cfg', 'clo',
  'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'yaml', 'yml', 'xml', 'svg', 'tikz', 'pgf',
  'asy', 'gp', 'plt', 'dat', 'r', 'rnw', 'py', 'lua', 'sh', 'latexmkrc', 'log', 'gitignore',
]);

export function isTextFile(name) {
  const base = name.split('/').pop().toLowerCase();
  if (base === 'latexmkrc' || base === '.latexmkrc' || base === 'makefile' || base === 'readme') return true;
  const ext = base.includes('.') ? base.split('.').pop() : '';
  return TEXT_EXT.has(ext);
}
