// Name the compiled PDF after the document's \title when it has one.

const TITLE_CHARS = 10;

// Accent commands (\'e, \"{o}, \~n ...) and the combining marks they stand for.
const ACCENTS = { "'": '\u0301', '`': '\u0300', '^': '\u0302', '"': '\u0308', '~': '\u0303', '=': '\u0304', '.': '\u0307', c: '\u0327', v: '\u030c', u: '\u0306', H: '\u030b' };
const SYMBOLS = { ss: 'ß', o: 'ø', O: 'Ø', ae: 'æ', AE: 'Æ', oe: 'œ', OE: 'Œ', aa: 'å', AA: 'Å', l: 'ł', L: 'Ł' };
// Commands whose argument is not part of the title text.
const DROP_ARG = new Set(['thanks', 'footnote', 'footnotemark', 'label', 'protect', 'vspace', 'hspace', 'linebreak', 'newline']);

function stripComments(src) {
  return src.replace(/(^|[^\\])%.*$/gm, '$1');
}

/** Content of the brace group opening at src[open] === '{', or null if unbalanced. */
function braceGroup(src, open) {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const ch = src[i];
    if (ch === '\\') i++;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return { body: src.slice(open + 1, i), end: i + 1 };
  }
  return null;
}

/** Remove \cmd{...} for commands whose argument is not title text. */
function dropArguments(s) {
  let out = '';
  let i = 0;
  const re = /\\([A-Za-z]+)\*?\s*(\[[^\]]*\])?\s*/y;
  while (i < s.length) {
    re.lastIndex = i;
    const m = s[i] === '\\' && re.exec(s);
    if (m && DROP_ARG.has(m[1])) {
      const j = re.lastIndex;
      const g = s[j] === '{' ? braceGroup(s, j) : null;
      out += ' ';
      i = g ? g.end : j;
    } else {
      out += s[i++];
    }
  }
  return out;
}

/** Turn the LaTeX source of a title into plain text. */
export function plainTitle(tex) {
  let s = dropArguments(tex);
  s = s.replace(/\\\\(\[[^\]]*\])?|(?<!\\)~/g, ' ');
  s = s.replace(/\\([ij])(?![A-Za-z])\s*/g, '$1'); // dotless i and j, written under accents
  s = s.replace(/\\([`'^"~=.]|[cvuH](?![A-Za-z]))\s*\{?\s*([A-Za-z])\}?/g, (_, a, ch) => ch + ACCENTS[a]);
  s = s.replace(/\\(ss|ae|AE|oe|OE|aa|AA|o|O|l|L)(?![A-Za-z])\s*(\{\})?/g, (_, c) => SYMBOLS[c]);
  s = s.replace(/\\([&%$#_{}])/g, '$1');
  s = s.replace(/\\[A-Za-z]+\*?|\\./g, ' ');
  s = s.replace(/[{}$]/g, '').replace(/-{2,3}/g, '-');
  return s.normalize('NFC').replace(/\s+/g, ' ').trim();
}

/** The plain-text \title of a LaTeX source, or null if it has none. */
export function extractTitle(src) {
  const text = stripComments(String(src ?? ''));
  const re = /\\title(?![A-Za-z@])\s*(?:\[[^\]]*\]\s*)?\{/g;
  for (let m; (m = re.exec(text)); ) {
    const g = braceGroup(text, re.lastIndex - 1);
    const title = g && plainTitle(g.body);
    if (title) return title;
  }
  return null;
}

/** File name for a PDF: the first ten characters of the title, else the project name. */
export function pdfFileName(title, projectName) {
  const clean = (s) => String(s ?? '').replace(/[^\p{L}\p{N}\- _]+/gu, '').replace(/\s+/g, ' ').trim();
  const fromTitle = clean(Array.from(clean(title)).slice(0, TITLE_CHARS).join(''));
  return fromTitle || clean(projectName) || 'output';
}

/** Content-Disposition value with an ASCII fallback and the UTF-8 name (RFC 6266). */
export function contentDisposition(type, filename) {
  const ascii = filename.normalize('NFD').replace(/[^\x20-\x7e]/g, '').replace(/["\\]/g, '').trim() || 'output';
  const ext = filename.match(/\.[A-Za-z0-9]+$/)?.[0] ?? '';
  const fallback = ascii.endsWith(ext) ? ascii : ascii + ext;
  return `${type}; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}
