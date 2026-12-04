import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function int(name, fallback) {
  const v = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

export const config = {
  root,
  port: int('PORT', 3000),
  host: process.env.HOST || '0.0.0.0',
  dataDir: path.resolve(process.env.DATA_DIR || path.join(root, 'data')),
  publicDir: path.join(root, 'public'),
  // When set, the whole app is behind a single shared password.
  password: process.env.APP_PASSWORD || '',
  // Secret used to sign the login cookie. Defaults to one derived from the password.
  sessionSecret: process.env.SESSION_SECRET || '',
  compileTimeoutMs: int('COMPILE_TIMEOUT', 120) * 1000,
  maxUploadMb: int('MAX_UPLOAD_MB', 50),
  // \write18 is disabled unless explicitly enabled. Only turn this on if you trust every user.
  shellEscape: process.env.ALLOW_SHELL_ESCAPE === 'true',
};

export const ENGINES = ['pdflatex', 'xelatex', 'lualatex'];
