import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLog, parseBlg } from '../server/logParser.js';

const LOG = `This is pdfTeX, Version 3.141592653-2.6-1.40.25 (TeX Live 2023) (preloaded format=pdflatex)
(./main.tex
LaTeX2e <2023-11-01>
(/usr/share/texlive/texmf-dist/tex/latex/base/report.cls
Document Class: report 2023/05/17 v1.4n Standard LaTeX document class
(/usr/share/texlive/texmf-dist/tex/latex/base/size12.clo))
(./main.aux (./chapters/introduction.aux))
(./chapters/introduction.tex
Chapter 1.
./chapters/introduction.tex:23: Undefined control sequence.
l.23 Oops \\undefinedthing
                          here.

LaTeX Warning: Reference \`nope' on page 2 undefined on input line 24.

./chapters/introduction.tex:26: LaTeX Error: \\begin{itemize} on input line 24 ended by \\end{enumerate}.

See the LaTeX manual or LaTeX Companion for explanation.
Type  H <return>  for immediate help.
 ...

l.26 \\end{enumerate}

)
Overfull \\hbox (25.97855pt too wide) in paragraph at lines 2--3
\\OT1/lmr/m/n/10 Text with av-ery-long-word
 []


Package hyperref Warning: Token not allowed in a PDF string (Unicode):
(hyperref)                removing \`math shift' on input line 30.


LaTeX Warning: There were undefined references.

 )
Output written on main.pdf (5 pages, 47141 bytes).
`;

test('parses file:line errors with context', () => {
  const entries = parseLog(LOG, { compileDir: '/data/compiles/x', mainDir: '' });
  const errors = entries.filter((e) => e.level === 'error');
  assert.equal(errors.length, 2);
  assert.deepEqual(
    errors.map((e) => [e.file, e.line]),
    [
      ['chapters/introduction.tex', 23],
      ['chapters/introduction.tex', 26],
    ],
  );
  assert.match(errors[0].context, /l\.23 Oops/);
  assert.doesNotMatch(errors[1].context, /See the LaTeX manual/);
  assert.match(errors[1].context, /l\.26/);
});

test('parses warnings, including multi-line package warnings', () => {
  const warnings = parseLog(LOG).filter((e) => e.level === 'warning');
  const ref = warnings.find((w) => w.message.includes('nope'));
  assert.equal(ref.file, 'chapters/introduction.tex');
  assert.equal(ref.line, 24);
  const hyper = warnings.find((w) => w.message.startsWith('hyperref:'));
  assert.ok(hyper, 'hyperref warning found');
  assert.match(hyper.message, /removing `math shift'/);
  assert.equal(hyper.line, 30);
  assert.equal(hyper.file, 'main.tex');
  assert.ok(warnings.some((w) => w.message === 'There were undefined references.'));
});

test('attributes box warnings reported after a file closes to that file', () => {
  const box = parseLog(LOG).find((e) => e.level === 'typesetting');
  assert.equal(box.file, 'chapters/introduction.tex');
  assert.equal(box.line, 2);
});

test('files outside the project resolve to null and subfolder main files are prefixed', () => {
  const log = `(./thesis.tex
(/usr/share/texlive/foo.sty
! LaTeX Error: Something broke.

l.12 \\foo
)
./parts/a.tex:3: Undefined control sequence.
l.3 \\bar
)`;
  const entries = parseLog(log, { mainDir: 'src' });
  assert.equal(entries[0].file, null);
  assert.equal(entries[0].line, 12);
  assert.equal(entries[1].file, 'src/parts/a.tex');
});

test('drops "Emergency stop" follow-up errors', () => {
  const log = `(./main.tex
! LaTeX Error: File \`missing.sty' not found.

Type X to quit or <RETURN> to proceed,
or enter new name. (Default extension: sty)

Enter file name:
./main.tex:3: Emergency stop.
<read *>

l.3

./main.tex:3: ==> Fatal error occurred, no output PDF file produced!
)`;
  const entries = parseLog(log);
  assert.equal(entries.length, 1);
  assert.match(entries[0].message, /missing\.sty/);
});

test('parses BibTeX and Biber logs', () => {
  const bibtex = `This is BibTeX
I was expecting a \`,' or a \`}'---line 5 of file references.bib
Warning--empty journal in knuth1984
--line 1 of file references.bib`;
  const b = parseBlg(bibtex);
  assert.equal(b[0].level, 'error');
  assert.equal(b[0].file, 'references.bib');
  assert.equal(b[0].line, 5);
  assert.equal(b[1].level, 'warning');

  const biber = `[0] Config.pm:307> INFO - This is Biber 2.19
[52] Utils.pm:410> ERROR - BibTeX subsystem: /tmp/biber_tmp_XXX/references.bib_1234.utf8, line 7, syntax error: found "}"`;
  const bb = parseBlg(biber);
  assert.equal(bb.length, 1);
  assert.equal(bb[0].file, 'references.bib');
  assert.equal(bb[0].line, 7);
});
