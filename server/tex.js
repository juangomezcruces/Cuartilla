// Locate the TeX tools (latexmk, synctex) even when they are not on the PATH that
// started Node, which is common on macOS (MacTeX) and with fresh TeX Live installs.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';

const isWin = process.platform === 'win32';

function texLiveYearDirs(root, archs) {
  try {
    return fs
      .readdirSync(root)
      .filter((d) => /^\d{4}$/.test(d))
      .sort()
      .reverse()
      .flatMap((year) => archs.map((a) => path.join(root, year, 'bin', a)));
  } catch {
    return [];
  }
}

function candidateDirs() {
  const dirs = [];
  if (process.env.TEX_BIN) dirs.push(...process.env.TEX_BIN.split(path.delimiter));
  dirs.push(...(process.env.PATH || '').split(path.delimiter));
  if (isWin) {
    const local = process.env.LOCALAPPDATA || '';
    const pf = process.env.ProgramFiles || 'C:\\Program Files';
    dirs.push(
      ...texLiveYearDirs('C:\\texlive', ['windows', 'win64', 'win32']),
      path.join(local, 'Programs', 'MiKTeX', 'miktex', 'bin', 'x64'),
      path.join(pf, 'MiKTeX', 'miktex', 'bin', 'x64'),
    );
  } else {
    dirs.push(
      '/Library/TeX/texbin',
      ...texLiveYearDirs('/usr/local/texlive', ['universal-darwin', 'x86_64-darwin', 'x86_64-linux', 'aarch64-linux']),
      '/opt/homebrew/bin',
      '/usr/local/bin',
      '/usr/bin',
    );
  }
  return [...new Set(dirs.filter(Boolean))];
}

const cache = new Map();

/** Absolute path of a TeX program, or null if it cannot be found. */
export function findTool(name) {
  if (cache.has(name)) return cache.get(name);
  const exts = isWin ? ['.exe', '.bat', '.cmd', ''] : [''];
  let found = null;
  outer: for (const dir of candidateDirs()) {
    for (const ext of exts) {
      const p = path.join(dir, name + ext);
      try {
        fs.accessSync(p, fs.constants.X_OK);
        if (fs.statSync(p).isFile()) {
          found = p;
          break outer;
        }
      } catch {}
    }
  }
  if (found) cache.set(name, found); // keep retrying while missing, so installing TeX needs no restart
  return found;
}

/** PATH for compiles: the tool's own folder first, so latexmk finds pdflatex, bibtex, biber… */
export function texPath() {
  const dir = findTool('latexmk') ? path.dirname(findTool('latexmk')) : null;
  return [dir, ...candidateDirs()].filter(Boolean).join(path.delimiter);
}

export const INSTALL_HELP =
  'LaTeX was not found on this computer, so Cuartilla cannot compile. Either run Cuartilla with Docker ' +
  '("docker compose up -d --build", which includes LaTeX), or install a TeX distribution: ' +
  'MacTeX on macOS (https://tug.org/mactex/), MiKTeX or TeX Live on Windows (https://miktex.org/), ' +
  'or TeX Live on Linux (e.g. "sudo apt install texlive-full latexmk"). Then press Recompile. ' +
  'If it is installed in an unusual folder, set TEX_BIN to the folder that contains latexmk.';

/** Log at startup whether TeX is available. */
export function reportTex() {
  const latexmk = findTool('latexmk');
  if (!latexmk) {
    console.warn(`\n⚠  ${INSTALL_HELP}\n`);
    return;
  }
  execFile(latexmk, ['-v'], { env: { ...process.env, PATH: texPath() } }, (err, stdout) => {
    const v = /Version\s+([\d.a-z]+)/i.exec(stdout || '')?.[1];
    console.log(err ? `latexmk found at ${latexmk} but failed to run: ${err.message}` : `Using latexmk ${v || ''} from ${latexmk}`);
    if (!findTool('synctex')) console.warn('synctex was not found: jumping between PDF and source will not work.');
  });
}
