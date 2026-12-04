// Parses TeX/LaTeX .log output (and BibTeX/Biber .blg) into structured entries.
// The compiler runs TeX with max_print_line=10000 and -file-line-error, so lines are not
// hard-wrapped and most errors carry "file:line:" prefixes.

const FILE_LINE_ERROR = /^((?:\.{0,2}\/|[A-Za-z]:[\\/]|[^\s:()]+\/)?[^\s:()]*\.[A-Za-z0-9]+):(\d+): (.*)$/;
const LATEX_WARNING = /^((?:La|Pdf|Xe|Lua)?TeX|LaTeX\s+\w+|Package\s+(\S+)|Class\s+(\S+)) Warning: (.*)$/;
const BOX_WARNING = /^(Overfull|Underfull) \\[hv]box.*?(?:at lines? (\d+)(?:--(\d+))?|has occurred while \\output is active|in alignment at lines? (\d+))/;
const INPUT_LINE = /on input line (\d+)/;

/**
 * Turn a path as it appears in the log into a project-relative path, or null for
 * files outside the project (e.g. TeX Live's own .sty/.cls files).
 */
function makeResolver({ compileDir = '', mainDir = '' } = {}) {
  const root = compileDir.replace(/\/+$/, '');
  return (p) => {
    if (!p) return null;
    let f = p.trim().replace(/^"|"$/g, '');
    if (root && f.startsWith(root + '/')) {
      f = f.slice(root.length + 1);
      return normalise(f);
    }
    if (f.startsWith('/') || /^[A-Za-z]:[\\/]/.test(f)) return null;
    f = f.replace(/^\.\//, '');
    return normalise(mainDir ? `${mainDir}/${f}` : f);
  };
}

function normalise(p) {
  const out = [];
  for (const seg of p.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (!out.length) return null;
      out.pop();
    } else out.push(seg);
  }
  return out.join('/') || null;
}

/** Track which file TeX is reading using the "(file ... )" convention. */
class FileStack {
  constructor() {
    this.stack = [];
  }
  get current() {
    for (let i = this.stack.length - 1; i >= 0; i--) if (this.stack[i]) return this.stack[i];
    return null;
  }
  feed(line) {
    // TeX often reports a paragraph's box warnings just after closing the file it came from,
    // so remember a file closed by a line that contains nothing but ")".
    let closed = null;
    const onlyClosers = /^\s*\)[\s)]*$/.test(line);
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '(') {
        const m = /^"?((?:\.{0,2}\/|\/|[A-Za-z]:[\\/])?[^\s()"]+?\.[A-Za-z0-9]{1,8})"?(?=[\s()]|$)/.exec(line.slice(i + 1));
        if (m && (m[1].includes('/') || /\.(tex|sty|cls|clo|cfg|def|fd|bbl|aux|toc|lof|lot|out|nav|ltx|ind|gls|bib|bbx|cbx|lbx|ldf)$/i.test(m[1]))) {
          this.stack.push(m[1]);
          i += m[0].length;
        } else {
          this.stack.push(null);
        }
      } else if (ch === ')') {
        const f = this.stack.pop();
        if (f && !closed) closed = f;
      }
    }
    if (onlyClosers && closed) this.justClosed = closed;
    else if (line.trim()) this.justClosed = null;
  }
}

export function parseLog(text, opts = {}) {
  const resolve = makeResolver(opts);
  const lines = String(text || '').split(/\r?\n/);
  const files = new FileStack();
  const entries = [];
  const seen = new Set();

  const push = (e) => {
    const key = `${e.level}|${e.file}|${e.line}|${e.message}`;
    if (seen.has(key)) return;
    seen.add(key);
    entries.push(e);
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // 1. "file:line: message" errors
    let m = FILE_LINE_ERROR.exec(line);
    if (m && !line.startsWith('(')) {
      const context = collectContext(lines, i + 1);
      if (isFollowUp(m[3]) && entries.some((e) => e.level === 'error')) {
        i = context.end;
        continue;
      }
      push({
        level: 'error',
        file: resolve(m[1]),
        rawFile: m[1],
        line: Number(m[2]),
        message: m[3].trim(),
        context: context.text,
      });
      i = context.end;
      continue;
    }

    // 2. "! message" errors (without file:line prefix)
    if (line.startsWith('! ')) {
      const context = collectContext(lines, i + 1);
      const lm = /^l\.(\d+)/m.exec(context.text);
      const message = line.slice(2).trim();
      if (!isFollowUp(message) || !entries.some((e) => e.level === 'error')) {
        push({
          level: 'error',
          file: resolve(files.current),
          rawFile: files.current,
          line: lm ? Number(lm[1]) : null,
          message,
          context: context.text,
        });
      }
      i = context.end;
      continue;
    }

    // 3. LaTeX / package / class warnings (may continue on following lines)
    m = LATEX_WARNING.exec(line);
    if (m) {
      const pkg = m[2] || m[3];
      let message = m[4];
      let j = i + 1;
      const contPrefix = pkg ? `(${pkg})` : null;
      while (j < lines.length && lines[j].trim() !== '') {
        const next = lines[j];
        if (contPrefix && next.startsWith(contPrefix)) {
          message += ' ' + next.slice(contPrefix.length).trim();
        } else if (!contPrefix && /^\s{2,}\S/.test(next) && !next.trim().startsWith('(')) {
          message += ' ' + next.trim();
        } else break;
        j++;
      }
      message = message.replace(/\s+/g, ' ').trim();
      const lm = INPUT_LINE.exec(message);
      push({
        level: 'warning',
        file: resolve(files.current),
        rawFile: files.current,
        line: lm ? Number(lm[1]) : null,
        message: pkg ? `${pkg}: ${message}` : message,
      });
      files.feed(lines.slice(i, j).join('\n').replace(/\([^()]*\)/g, ''));
      i = j - 1;
      continue;
    }

    // 4. Over/underfull boxes
    m = BOX_WARNING.exec(line);
    if (m) {
      const ln = m[2] || m[4];
      const src = files.justClosed || files.current;
      push({
        level: 'typesetting',
        file: resolve(src),
        rawFile: src,
        line: ln ? Number(ln) : null,
        message: line.replace(/\s+\[\]\s*$/, '').trim(),
      });
      // skip the box's dumped content
      let j = i + 1;
      while (j < lines.length && lines[j].trim() !== '' && !/^\s*\[\]\s*$/.test(lines[j]) && lines[j].length < 400 && !/[()]/.test(lines[j][0] ?? '')) j++;
      i = Math.max(i, j - 1);
      continue;
    }

    files.feed(line);
  }

  return entries;
}

// Messages TeX prints after a real error; not useful on their own.
function isFollowUp(msg) {
  return /^(Emergency stop|==> Fatal error occurred|Job aborted|Fatal error occurred)/.test(msg.trim());
}

const BOILERPLATE = /^(See the .* (manual|documentation)|Type {1,2}H <return>|You're in trouble here|Try typing {2}<return>|\s*\.\.\.\s*$|For immediate help type H)/;

function collectContext(lines, start) {
  const out = [];
  let j = start;
  // Read until the "l.<n>" line (plus the one after it), the next message, or 12 lines.
  for (; j < lines.length && j < start + 14; j++) {
    const l = lines[j];
    if (l.startsWith('! ') || (FILE_LINE_ERROR.test(l) && !l.startsWith('l.'))) {
      j--;
      break;
    }
    if (/^l\.\d+/.test(l)) {
      out.push(l);
      if (j + 1 < lines.length && lines[j + 1].trim() !== '') out.push(lines[++j]);
      break;
    }
    if (l.trim() === '' && out.length && j + 1 < lines.length && lines[j + 1].trim() === '') break;
    if (l.trim() && !BOILERPLATE.test(l)) out.push(l);
  }
  return { text: out.join('\n').trim(), end: Math.max(start - 1, j) };
}

/** Parse a BibTeX or Biber .blg file. */
export function parseBlg(text, opts = {}) {
  const resolve = makeResolver(opts);
  const entries = [];
  const lines = String(text || '').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m;
    // Biber: "[123] Utils.pm:409> ERROR - message" / "WARN - message"
    if ((m = /\b(ERROR|WARN) - (.*)$/.exec(line))) {
      const msg = m[2].trim();
      const fm = /BibTeX subsystem: (.+?\.bib)_\d+\.utf8, line (\d+)/.exec(msg) || /file '([^']+\.bib)'.*?line (\d+)/.exec(msg);
      entries.push({
        level: m[1] === 'ERROR' ? 'error' : 'warning',
        file: fm ? resolve(fm[1].split('/').pop()) : null,
        line: fm ? Number(fm[2]) : null,
        message: `Biber: ${msg}`,
      });
      continue;
    }
    // BibTeX: "I was expecting a `,' or a `}'---line 5 of file references.bib"
    if ((m = /^(.*?)-{3}line (\d+) of file (.+)$/.exec(line))) {
      const msg = m[1].trim() || (lines[i - 1] || '').trim() || 'BibTeX error';
      entries.push({ level: 'error', file: resolve(m[3].trim()), line: Number(m[2]), message: `BibTeX: ${msg}` });
      continue;
    }
    if ((m = /^Warning--(.*)$/.exec(line))) {
      const next = lines[i + 1] || '';
      const lm = /^--line (\d+) of file (.+)$/.exec(next);
      entries.push({
        level: 'warning',
        file: lm ? resolve(lm[2].trim()) : null,
        line: lm ? Number(lm[1]) : null,
        message: `BibTeX: ${m[1].trim()}`,
      });
      continue;
    }
    if ((m = /^I couldn't open (.*)$/.exec(line)) || (m = /^I found no (.*)$/.exec(line))) {
      entries.push({ level: 'error', file: null, line: null, message: `BibTeX: ${line.trim()}` });
    }
  }
  return entries;
}
