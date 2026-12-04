import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractTitle, plainTitle, pdfFileName, contentDisposition } from '../server/title.js';

test('finds the document title', () => {
  assert.equal(extractTitle('\\documentclass{article}\n\\title{Automated Political Stance Identification}\n'), 'Automated Political Stance Identification');
  assert.equal(extractTitle('\\title[Short]{The {Long} Title}'), 'The Long Title');
  assert.equal(extractTitle('\\begin{document}\\maketitle\\end{document}'), null);
});

test('ignores lookalike commands and comments', () => {
  assert.equal(extractTitle('\\titleformat{\\section}{x}\n\\titlepage'), null);
  assert.equal(extractTitle('% \\title{Old}\n\\title{New} % 50\\% done'), 'New');
  assert.equal(extractTitle('\\title{}\n\\title{Second}'), 'Second');
});

test('turns LaTeX markup into plain text', () => {
  assert.equal(plainTitle('A \\textbf{bold}\\\\ claim\\thanks{Funded by {X}.}'), 'A bold claim');
  assert.equal(plainTitle("Pol\\'{\\i}tica y \\\"Ubung~--- Gr\\\"o\\ss e"), 'Política y Übung - Größe');
  assert.equal(plainTitle('Espa\\~na en~1975'), 'España en 1975');
  assert.equal(plainTitle('Cats \\& Dogs: $\\alpha$-tests'), 'Cats & Dogs: -tests');
});

test('names the PDF after the first ten characters of the title', () => {
  assert.equal(pdfFileName('Automated Political Stance Identification', 'APSI tool'), 'Automated');
  assert.equal(pdfFileName('Política y democracia', 'p'), 'Política y');
  assert.equal(pdfFileName('Cats & Dogs: a study', 'p'), 'Cats Dogs');
  assert.equal(pdfFileName(null, 'APSI tool'), 'APSI tool');
  assert.equal(pdfFileName('$$', 'APSI tool'), 'APSI tool');
  assert.equal(pdfFileName(null, '???'), 'output');
});

test('builds a header with an ASCII fallback', () => {
  assert.equal(contentDisposition('attachment', 'Automated.pdf'), "attachment; filename=\"Automated.pdf\"; filename*=UTF-8''Automated.pdf");
  assert.equal(contentDisposition('inline', 'Política y.pdf'), "inline; filename=\"Politica y.pdf\"; filename*=UTF-8''Pol%C3%ADtica%20y.pdf");
});
