// CodeMirror 6 setup for LaTeX editing.
import { EditorState, Compartment, Prec } from '@codemirror/state';
import {
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
  drawSelection,
  dropCursor,
  rectangularSelection,
  crosshairCursor,
  highlightSpecialChars,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab, toggleComment } from '@codemirror/commands';
import {
  StreamLanguage,
  HighlightStyle,
  syntaxHighlighting,
  bracketMatching,
  foldGutter,
  indentOnInput,
  foldKeymap,
  indentUnit,
} from '@codemirror/language';
import { searchKeymap, highlightSelectionMatches, search } from '@codemirror/search';
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
  snippetCompletion,
} from '@codemirror/autocomplete';
import { lintGutter, setDiagnostics, lintKeymap } from '@codemirror/lint';
import { stex } from '@codemirror/legacy-modes/mode/stex';
import { tags as t } from '@lezer/highlight';
import { vim } from '@replit/codemirror-vim';
import { COMMANDS, ENVIRONMENTS } from './latexData.js';

const latexLanguage = StreamLanguage.define(stex);

const highlight = HighlightStyle.define([
  { tag: t.tagName, color: 'var(--syn-command)' },
  { tag: t.keyword, color: 'var(--syn-keyword)', fontWeight: '600' },
  { tag: t.comment, color: 'var(--syn-comment)', fontStyle: 'italic' },
  { tag: t.bracket, color: 'var(--syn-bracket)' },
  { tag: t.atom, color: 'var(--syn-atom)' },
  { tag: t.number, color: 'var(--syn-number)' },
  { tag: t.special(t.variableName), color: 'var(--syn-math)' },
  { tag: t.invalid, color: 'var(--syn-error)' },
]);

const baseTheme = EditorView.theme({
  '&': { height: '100%', backgroundColor: 'var(--editor-bg)', color: 'var(--text)' },
  '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.6' },
  '.cm-content': { caretColor: 'var(--accent)', padding: '12px 0' },
  '.cm-gutters': {
    backgroundColor: 'var(--editor-gutter)',
    color: 'var(--text-faint)',
    border: 'none',
    borderRight: '1px solid var(--border)',
  },
  '.cm-activeLine': { backgroundColor: 'var(--editor-active-line)' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--editor-active-line)', color: 'var(--text-muted)' },
  '&.cm-focused .cm-cursor': { borderLeftColor: 'var(--accent)', borderLeftWidth: '2px' },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection': {
    backgroundColor: 'var(--editor-selection) !important',
  },
  '.cm-selectionMatch': { backgroundColor: 'var(--editor-match)' },
  '&.cm-focused .cm-matchingBracket': { backgroundColor: 'var(--editor-match)', outline: '1px solid var(--border-strong)' },
  '.cm-tooltip': {
    backgroundColor: 'var(--surface-raised)',
    border: '1px solid var(--border)',
    borderRadius: '8px',
    boxShadow: 'var(--shadow-md)',
    overflow: 'hidden',
  },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--accent)', color: 'var(--on-accent)' },
  '.cm-tooltip-autocomplete > ul': { fontFamily: 'var(--font-mono)', maxHeight: '18em' },
  '.cm-completionDetail': { color: 'var(--text-faint)', fontStyle: 'normal', marginLeft: '1em' },
  '.cm-tooltip-autocomplete > ul > li[aria-selected] .cm-completionDetail': { color: 'inherit', opacity: '0.75' },
  '.cm-panels': { backgroundColor: 'var(--surface)', color: 'var(--text)' },
  '.cm-panels-bottom': { borderTop: '1px solid var(--border)' },
  '.cm-search input, .cm-search button': { fontSize: '13px' },
  '.cm-textfield': {
    backgroundColor: 'var(--input-bg)',
    border: '1px solid var(--border)',
    borderRadius: '4px',
    color: 'var(--text)',
  },
  '.cm-button': {
    backgroundImage: 'none',
    backgroundColor: 'var(--surface-raised)',
    border: '1px solid var(--border)',
    borderRadius: '4px',
    color: 'var(--text)',
  },
  '.cm-foldPlaceholder': { backgroundColor: 'var(--surface-raised)', border: '1px solid var(--border)', color: 'var(--text-muted)' },
  '.cm-lintRange-error': { backgroundImage: 'none', textDecoration: 'underline wavy var(--danger)', textUnderlineOffset: '3px' },
  '.cm-lintRange-warning': { backgroundImage: 'none', textDecoration: 'underline wavy var(--warning)', textUnderlineOffset: '3px' },
  '.cm-diagnostic-error': { borderLeftColor: 'var(--danger)' },
  '.cm-diagnostic-warning': { borderLeftColor: 'var(--warning)' },
  '.cm-flash-line': { animation: 'cm-flash 1.6s ease-out' },
});

// ---------- autocompletion ----------

function latexCompletions(getProjectIndex) {
  const commandOptions = COMMANDS.map((c) =>
    c.snippet
      ? snippetCompletion(c.snippet, { label: c.label, detail: c.detail, type: 'function' })
      : { label: c.label, detail: c.detail, type: 'function' },
  );
  const envOptions = ENVIRONMENTS.map((env) =>
    snippetCompletion(`\\begin{${env.name}}${env.args || ''}\n  ${env.body || '${}'}\n\\end{${env.name}}`, {
      label: `\\begin{${env.name}}`,
      detail: env.detail || 'environment',
      type: 'class',
      boost: 1,
    }),
  );

  return (ctx) => {
    const line = ctx.state.doc.lineAt(ctx.pos);
    const before = line.text.slice(0, ctx.pos - line.from);

    // Inside \ref{...}, \cite{...}, \input{...}, \begin{...}
    const arg = /\\([a-zA-Z]+\*?)(?:\[[^\]]*\])?\{([^{}]*)$/.exec(before);
    if (arg) {
      const cmd = arg[1];
      const typed = arg[2];
      const lastComma = typed.lastIndexOf(',');
      const from = ctx.pos - (typed.length - lastComma - 1);
      const idx = getProjectIndex();
      let options = null;
      if (/^(ref|eqref|pageref|autoref|cref|Cref|nameref|vref)$/.test(cmd)) {
        options = idx.labels.map((l) => ({ label: l.key, detail: l.file, type: 'constant' }));
      } else if (/^(cite|citep|citet|citeauthor|citeyear|parencite|textcite|autocite|footcite|nocite|fullcite)\*?$/.test(cmd)) {
        options = idx.cites.map((c) => ({ label: c.key, detail: c.title, type: 'text' }));
      } else if (/^(input|include|subfile)$/.test(cmd)) {
        options = idx.files
          .filter((f) => f.endsWith('.tex'))
          .map((f) => ({ label: cmd === 'include' ? f.replace(/\.tex$/, '') : f, type: 'variable' }));
      } else if (/^(includegraphics)$/.test(cmd)) {
        options = idx.files.filter((f) => /\.(png|jpe?g|pdf|eps|svg)$/i.test(f)).map((f) => ({ label: f, type: 'variable' }));
      } else if (/^(bibliography|addbibresource)$/.test(cmd)) {
        options = idx.files
          .filter((f) => f.endsWith('.bib'))
          .map((f) => ({ label: cmd === 'bibliography' ? f.replace(/\.bib$/, '') : f, type: 'variable' }));
      } else if (/^(begin|end)$/.test(cmd)) {
        options = ENVIRONMENTS.map((e) => ({ label: e.name, type: 'class' }));
      } else if (cmd === 'usepackage') {
        options = PACKAGES.map((p) => ({ label: p, type: 'namespace' }));
      }
      if (options) return { from, options, validFor: /^[^,}]*$/ };
    }

    const word = ctx.matchBefore(/\\[a-zA-Z@]*\*?/);
    if (!word || (word.from === word.to && !ctx.explicit)) return null;
    if (word.text === '\\' && !ctx.explicit && word.from === word.to) return null;
    const custom = getProjectIndex().commands.map((c) => ({ label: c, detail: 'defined in project', type: 'function' }));
    return {
      from: word.from,
      options: [...envOptions, ...commandOptions, ...custom],
      validFor: /^\\[a-zA-Z@]*\*?$/,
    };
  };
}

const PACKAGES = [
  'amsmath', 'amssymb', 'amsthm', 'mathtools', 'graphicx', 'hyperref', 'geometry', 'booktabs', 'xcolor',
  'tikz', 'pgfplots', 'biblatex', 'natbib', 'cleveref', 'siunitx', 'listings', 'minted', 'float', 'caption',
  'subcaption', 'enumitem', 'fancyhdr', 'babel', 'csquotes', 'microtype', 'fontspec', 'inputenc', 'fontenc',
  'lmodern', 'multirow', 'tabularx', 'longtable', 'array', 'algorithm', 'algpseudocode', 'todonotes', 'url',
  'setspace', 'titlesec', 'appendix', 'lipsum', 'xspace', 'physics', 'bm', 'mhchem', 'chemfig', 'tcolorbox',
];

// ---------- public API ----------

export const compartments = {
  keymap: new Compartment(),
  wrap: new Compartment(),
  fontSize: new Compartment(),
  spellcheck: new Compartment(),
  language: new Compartment(),
  readOnly: new Compartment(),
};

export function fontSizeTheme(px) {
  return EditorView.theme({ '&': { fontSize: `${px}px` } });
}

export function languageFor(path) {
  return /\.(tex|sty|cls|ltx|dtx|bbx|cbx|def|tikz)$/i.test(path) ? latexLanguage : [];
}

/**
 * Build the extension list for one document.
 * opts: { path, prefs, onChange(update), commands: {compile, save, syncToPdf}, getProjectIndex }
 */
export function createExtensions(opts) {
  const { prefs, commands } = opts;
  return [
    compartments.keymap.of(prefs.keymap === 'vim' ? vim() : []),
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightSpecialChars(),
    history(),
    foldGutter(),
    lintGutter(),
    drawSelection(),
    dropCursor(),
    EditorState.allowMultipleSelections.of(true),
    indentOnInput(),
    indentUnit.of('  '),
    syntaxHighlighting(highlight),
    bracketMatching(),
    closeBrackets(),
    autocompletion({ override: [latexCompletions(opts.getProjectIndex)], icons: false, activateOnTyping: true }),
    rectangularSelection(),
    crosshairCursor(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    search({ top: false }),
    compartments.language.of(languageFor(opts.path)),
    compartments.wrap.of(prefs.wrap ? EditorView.lineWrapping : []),
    compartments.fontSize.of(fontSizeTheme(prefs.fontSize)),
    compartments.spellcheck.of(EditorView.contentAttributes.of({ spellcheck: prefs.spellcheck ? 'true' : 'false' })),
    compartments.readOnly.of(EditorState.readOnly.of(false)),
    baseTheme,
    Prec.highest(
      keymap.of([
        { key: 'Mod-Enter', run: () => (commands.compile(), true) },
        { key: 'Mod-s', run: () => (commands.compile(), true), preventDefault: true },
        { key: 'Mod-Alt-j', run: () => (commands.syncToPdf(), true) },
        { key: 'Mod-/', run: toggleComment },
        { key: 'Mod-b', run: wrapWith('\\textbf{', '}') },
        { key: 'Mod-i', run: wrapWith('\\textit{', '}') },
      ]),
    ),
    keymap.of([
      ...closeBracketsKeymap,
      ...defaultKeymap,
      ...searchKeymap,
      ...historyKeymap,
      ...foldKeymap,
      ...completionKeymap,
      ...lintKeymap,
      indentWithTab,
    ]),
    EditorView.updateListener.of((u) => opts.onUpdate?.(u)),
  ];
}

function wrapWith(open, close) {
  return (view) => {
    view.dispatch(
      view.state.changeByRange((range) => {
        const text = view.state.sliceDoc(range.from, range.to);
        const insert = open + text + close;
        return {
          changes: { from: range.from, to: range.to, insert },
          range: range.empty
            ? { anchor: range.from + open.length, head: range.from + open.length }
            : { anchor: range.from + open.length, head: range.from + open.length + text.length },
        };
      }),
    );
    return true;
  };
}

export function makeState(doc, opts) {
  return EditorState.create({ doc, extensions: createExtensions(opts) });
}

export function diagnosticsFor(state, entries) {
  const diags = [];
  for (const e of entries) {
    if (!e.line || e.line > state.doc.lines) continue;
    const line = state.doc.line(e.line);
    diags.push({
      from: line.from,
      to: Math.max(line.from, line.to),
      severity: e.level === 'error' ? 'error' : e.level === 'warning' ? 'warning' : 'info',
      message: e.message,
      source: 'LaTeX',
    });
  }
  return setDiagnostics(state, diags);
}

export { EditorView, EditorState };
