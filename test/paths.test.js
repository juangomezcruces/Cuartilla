import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanRelPath, resolveInside, isTextFile } from '../server/paths.js';

test('accepts normal relative paths', () => {
  assert.equal(cleanRelPath('main.tex'), 'main.tex');
  assert.equal(cleanRelPath('/chapters/intro.tex'), 'chapters/intro.tex');
  assert.equal(cleanRelPath('figs\\plot.png'), 'figs/plot.png');
  assert.equal(cleanRelPath('Kapitel/Einführung.tex'), 'Kapitel/Einführung.tex');
});

test('rejects traversal and odd paths', () => {
  for (const bad of ['', '..', '../x', 'a/../../b', 'a//b', './a', 'a\0b', 'a:b', '.cuartilla/x', 'x'.repeat(600)]) {
    assert.throws(() => cleanRelPath(bad), undefined, `should reject ${JSON.stringify(bad)}`);
  }
});

test('resolveInside stays inside the base', () => {
  const { full } = resolveInside('/data/p', 'a/b.tex');
  assert.equal(full, '/data/p/a/b.tex');
  assert.throws(() => resolveInside('/data/p', '../q/x'));
});

test('detects text files', () => {
  assert.ok(isTextFile('main.tex'));
  assert.ok(isTextFile('refs.bib'));
  assert.ok(isTextFile('.latexmkrc'));
  assert.ok(!isTextFile('fig.png'));
  assert.ok(!isTextFile('paper.pdf'));
});
