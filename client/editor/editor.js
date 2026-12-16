// The project editor: file tree, CodeMirror, PDF preview and logs.
import { api } from '../api.js';
import { h, icon, button, iconButton, toast, prompt, confirm, menu, dialog, prefs, applyTheme, formatBytes } from '../ui.js';
import { makeState, diagnosticsFor, compartments, fontSizeTheme, EditorView, EditorState } from './codemirror.js';
import { vim } from '@replit/codemirror-vim';
import { PdfViewer } from './pdfviewer.js';
import { FileTree, IMAGE_RE } from './filetree.js';
import { LogPanel } from './logs.js';

const ENGINES = [
  ['pdflatex', 'pdfLaTeX'],
  ['xelatex', 'XeLaTeX'],
  ['lualatex', 'LuaLaTeX'],
];
const INDEXED = /\.(tex|bib|sty|cls)$/i;

export async function openEditor(root, id, session) {
  let project;
  try {
    project = await api.getProject(id);
  } catch (err) {
    root.append(
      h('div', { class: 'center-msg' }, h('h2', {}, 'Could not open project'), h('p', { class: 'muted' }, err.message), h('a', { class: 'btn', href: '#/' }, 'Back to projects')),
    );
    return { destroy() {} };
  }
  document.title = `${project.name} · Cuartilla`;

  // ---------------------------------------------------------------- state
  const docs = new Map(); // path -> { state, saved: string, timer, saving: Promise|null, error }
  const texts = new Map(); // path -> latest text for indexing (tex/bib)
  let files = project.files;
  let openPath = null;
  let lastResult = project.lastCompile;
  let compiling = false;
  let compileQueued = false;
  let autoTimer = null;
  let destroyed = false;
  let indexCache = null;

  // ---------------------------------------------------------------- DOM
  const nameBtn = h('button', { type: 'button', class: 'project-name', title: 'Rename project', onclick: renameProject }, project.name);
  const saveStatus = h('span', { class: 'save-status muted', 'aria-live': 'polite' });
  const compileBtn = h('button', { type: 'button', class: 'btn primary compile-btn', onclick: () => compile(), title: 'Recompile (Ctrl/Cmd+Enter)' }, icon('refresh'), h('span', {}, 'Recompile'));
  const compileMenuBtn = h(
    'button',
    { type: 'button', class: 'btn primary compile-caret', 'aria-label': 'Compile options', 'data-align': 'right', onclick: (e) => showCompileMenu(e.currentTarget) },
    icon('chevronDown', 14),
  );

  const layoutBtns = h(
    'div',
    { class: 'segmented', role: 'group', 'aria-label': 'Layout' },
    [
      ['files', 'Files'],
      ['editor', 'Editor'],
      ['split', 'Split'],
      ['pdf', 'PDF'],
    ].map(([mode, label]) => h('button', { type: 'button', 'data-mode': mode, onclick: () => setLayout(mode) }, label)),
  );

  const header = h(
    'header',
    { class: 'topbar editor-topbar' },
    h('a', { class: 'icon-btn', href: '#/', title: 'All projects', 'aria-label': 'All projects' }, icon('back')),
    h('a', { class: 'brand compact', href: '#/' }, h('img', { src: '/favicon.svg', alt: 'Cuartilla', width: 20, height: 20 })),
    nameBtn,
    saveStatus,
    h('div', { class: 'spacer' }),
    layoutBtns,
    h('div', { class: 'btn-group' }, compileBtn, compileMenuBtn),
    iconButton('download', 'Download', (e) => {
      e.currentTarget.dataset.align = 'right';
      menu(
        [
          { label: 'PDF', icon: 'file', disabled: !lastResult?.pdf, onClick: () => (location.href = api.pdfUrl(id, true)) },
          { label: 'Source (.zip)', icon: 'zip', onClick: () => (location.href = api.zipUrl(id)) },
        ],
        e.currentTarget,
      );
    }),
    iconButton('settings', 'Settings', (e) => showSettingsMenu(e.currentTarget)),
  );

  // Sidebar
  const uploadInput = h('input', { type: 'file', multiple: true, hidden: true });
  const sidebarTools = h(
    'div',
    { class: 'pane-toolbar' },
    h('span', { class: 'pane-title' }, 'Files'),
    h('div', { class: 'spacer' }),
    iconButton('filePlus', 'New file', () => newFile('')),
    iconButton('folderPlus', 'New folder', () => newFolder('')),
    iconButton('upload', 'Upload files', () => pickUpload('')),
  );
  const treeHost = h('div', { class: 'tree-host' });
  const outlineList = h('ul', { class: 'outline-list' });
  const outlineSection = h(
    'details',
    { class: 'outline', open: true },
    h('summary', { class: 'pane-toolbar' }, h('span', { class: 'pane-title' }, 'Outline')),
    outlineList,
  );
  const sidebar = h('aside', { class: 'sidebar' }, sidebarTools, treeHost, outlineSection, uploadInput);

  // Editor pane
  const filePathLabel = h('span', { class: 'current-file' });
  const editorHost = h('div', { class: 'cm-host' });
  const previewHost = h('div', { class: 'file-preview', hidden: true });
  const editorPane = h(
    'section',
    { class: 'editor-pane', 'aria-label': 'Source editor' },
    h(
      'div',
      { class: 'pane-toolbar' },
      filePathLabel,
      h('div', { class: 'spacer' }),
      h('button', { type: 'button', class: 'btn small ghost', title: 'Show this position in the PDF (Ctrl/Cmd+Alt+J)', onclick: () => syncToPdf() }, h('span', {}, 'Go to PDF'), icon('arrowRight', 14)),
    ),
    editorHost,
    previewHost,
  );

  // PDF pane
  const logsBtn = h('button', { type: 'button', class: 'btn small logs-btn', onclick: () => logPanel.toggle() }, icon('logs', 14), h('span', {}, 'Logs'));
  const pageLabel = h('span', { class: 'page-label muted' }, '');
  const zoomLabel = h('button', { type: 'button', class: 'btn small ghost zoom-label', title: 'Zoom options', 'data-align': 'right', onclick: (e) => showZoomMenu(e.currentTarget) }, '100%');
  const pdfScroll = h('div', { class: 'pdf-scroll', tabindex: '0', 'aria-label': 'PDF preview' });
  const pdfEmpty = h('div', { class: 'pdf-empty' });
  const pdfBody = h('div', { class: 'pdf-body' }, pdfScroll, pdfEmpty);
  const pdfPane = h(
    'section',
    { class: 'pdf-pane', 'aria-label': 'PDF preview' },
    h(
      'div',
      { class: 'pane-toolbar' },
      logsBtn,
      h('div', { class: 'spacer' }),
      pageLabel,
      iconButton('zoomOut', 'Zoom out', () => viewer.zoomOut()),
      zoomLabel,
      iconButton('zoomIn', 'Zoom in', () => viewer.zoomIn()),
    ),
    pdfBody,
  );

  const splitA = h('div', { class: 'splitter', role: 'separator', 'aria-orientation': 'vertical', 'aria-label': 'Resize file panel' });
  const splitB = h('div', { class: 'splitter split-b', role: 'separator', 'aria-orientation': 'vertical', 'aria-label': 'Resize editor and PDF' });
  const workspace = h('div', { class: 'workspace' }, sidebar, splitA, editorPane, splitB, pdfPane);
  const appEl = h('div', { class: 'editor-app' }, header, workspace);
  root.append(appEl);

  // ---------------------------------------------------------------- components
  const view = new EditorView({ parent: editorHost, state: EditorState.create({ doc: '' }) });

  const viewer = new PdfViewer(pdfScroll, {
    onDoubleClick: syncFromPdf,
    onState: ({ page, pages, scale }) => {
      pageLabel.textContent = pages ? `${page} / ${pages}` : '';
      zoomLabel.textContent = `${Math.round(scale * 100)}%`;
    },
  });

  const tree = new FileTree(treeHost, {
    onOpen: (p) => {
      showEditor();
      openFile(p);
    },
    onAction: fileAction,
    onUpload: (fs, dir) => uploadFiles(fs, dir),
    onMove: moveInto,
  });

  const logPanel = new LogPanel(pdfBody, {
    onJump: (file, line) => jumpTo(file, line),
    onClose: () => logPanel.toggle(false),
    loadRawLog: () => api.rawLog(id),
    onClearCache: async () => {
      await flushAll();
      compile({ clean: true });
    },
  });

  // ---------------------------------------------------------------- layout & splitters
  // Small screens show one pane at a time, as tabs: files, editor or PDF.
  const compact = matchMedia('(max-width: 800px)');
  function setLayout(mode) {
    if (mode !== 'files') prefs.set('layout', mode);
    const shown = compact.matches && mode === 'split' ? 'editor' : mode;
    workspace.dataset.layout = shown;
    layoutBtns.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.mode === shown));
  }
  const restoreLayout = () => setLayout(prefs.get('layout') || 'split');
  compact.addEventListener('change', restoreLayout);
  restoreLayout();

  function showEditor() {
    if (compact.matches) setLayout('editor');
  }

  workspace.style.setProperty('--sidebar-w', `${prefs.get('sidebarWidth') || 240}px`);
  const setFrac = (f) => {
    workspace.style.setProperty('--editor-col', `${f}fr`);
    workspace.style.setProperty('--pdf-col', `${1 - f}fr`);
  };
  setFrac(prefs.get('editorFrac') || 0.5);

  function dragSplitter(el, onMove) {
    el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      appEl.classList.add('resizing');
      const move = (ev) => onMove(ev);
      const up = () => {
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerup', up);
        appEl.classList.remove('resizing');
      };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
    });
  }
  dragSplitter(splitA, (e) => {
    const w = Math.min(480, Math.max(160, e.clientX - workspace.getBoundingClientRect().left));
    workspace.style.setProperty('--sidebar-w', `${w}px`);
    prefs.set('sidebarWidth', w);
  });
  dragSplitter(splitB, (e) => {
    const r = editorPane.getBoundingClientRect();
    const total = r.width + pdfPane.getBoundingClientRect().width;
    const frac = Math.min(0.85, Math.max(0.15, (e.clientX - r.left) / total));
    setFrac(frac);
    prefs.set('editorFrac', frac);
  });

  // ---------------------------------------------------------------- files
  function editorOpts(path) {
    return {
      path,
      prefs: { keymap: prefs.get('keymap'), wrap: prefs.get('wrap'), fontSize: prefs.get('fontSize'), spellcheck: prefs.get('spellcheck') },
      commands: { compile: () => compile(), syncToPdf: () => syncToPdf() },
      getProjectIndex,
      onUpdate: (u) => {
        if (u.docChanged && openPath === path) onDocChanged(path);
        if (u.docChanged || u.selectionSet) scheduleOutline();
      },
    };
  }

  function isText(path) {
    const f = files.find((x) => x.path === path);
    return f ? f.text : !IMAGE_RE.test(path) && !/\.pdf$/i.test(path);
  }

  async function openFile(path, { line } = {}) {
    if (openPath && docs.has(openPath)) docs.get(openPath).state = view.state;
    const entry = files.find((f) => f.path === path && f.type === 'file');
    if (!entry) return toast(`File not found: ${path}`, 'error');

    openPath = path;
    tree.setActive(path);
    filePathLabel.replaceChildren(icon(IMAGE_RE.test(path) ? 'image' : 'file', 14), h('span', {}, path));
    prefs.set(`last:${id}`, path);

    if (!isText(path)) {
      editorHost.hidden = true;
      previewHost.hidden = false;
      renderPreview(entry);
      outlineList.replaceChildren();
      return;
    }
    editorHost.hidden = false;
    previewHost.hidden = true;
    previewHost.replaceChildren();

    let d = docs.get(path);
    if (!d) {
      let text;
      try {
        text = await api.readFile(id, path);
      } catch (err) {
        return toast(err.message, 'error');
      }
      if (openPath !== path || destroyed) return;
      d = { state: makeState(text, editorOpts(path)), saved: text, timer: null, saving: null };
      docs.set(path, d);
      texts.set(path, text);
    }
    view.setState(d.state);
    applyDiagnostics();
    updateOutline();
    if (line) goToLine(line);
    view.focus();
  }

  function renderPreview(entry) {
    const url = api.fileUrl(id, entry.path);
    const info = h('p', { class: 'muted' }, `${entry.path} · ${formatBytes(entry.size)}`);
    const dl = h('a', { class: 'btn', href: url, download: entry.path.split('/').pop() }, icon('download'), h('span', {}, 'Download'));
    if (IMAGE_RE.test(entry.path)) {
      previewHost.replaceChildren(h('div', { class: 'preview-inner' }, h('img', { src: `${url}&t=${entry.mtime}`, alt: entry.path }), info, dl));
    } else {
      previewHost.replaceChildren(h('div', { class: 'preview-inner' }, icon('file', 48), h('p', {}, 'This file cannot be edited here.'), info, dl));
    }
  }

  function goToLine(line, flash = true) {
    const n = Math.min(Math.max(1, line), view.state.doc.lines);
    const l = view.state.doc.line(n);
    view.dispatch({ selection: { anchor: l.from }, effects: EditorView.scrollIntoView(l.from, { y: 'center' }) });
    if (flash) {
      requestAnimationFrame(() => {
        const dom = view.domAtPos(l.from).node;
        const lineEl = (dom.nodeType === 1 ? dom : dom.parentElement)?.closest('.cm-line');
        if (lineEl) {
          lineEl.classList.remove('cm-flash-line');
          void lineEl.offsetWidth;
          lineEl.classList.add('cm-flash-line');
        }
      });
    }
    view.focus();
  }

  async function jumpTo(file, line) {
    showEditor();
    if (openPath !== file) await openFile(file, { line });
    else goToLine(line);
  }

  async function refreshFiles() {
    files = await api.listFiles(id);
    tree.setEntries(files);
    indexCache = null;
  }

  // ---------------------------------------------------------------- saving
  function onDocChanged(path) {
    const d = docs.get(path);
    if (!d) return;
    d.state = view.state;
    texts.set(path, view.state.doc.toString());
    indexCache = null;
    setSaveStatus('Unsaved changes');
    clearTimeout(d.timer);
    d.timer = setTimeout(() => saveDoc(path), 800);
  }

  async function saveDoc(path) {
    const d = docs.get(path);
    if (!d) return;
    clearTimeout(d.timer);
    d.timer = null;
    if (d.saving) await d.saving;
    const state = path === openPath ? view.state : d.state;
    const text = state.doc.toString();
    if (text === d.saved) return updateSaveStatus();
    setSaveStatus('Saving…');
    d.saving = api
      .writeFile(id, path, text)
      .then(() => {
        d.saved = text;
        d.error = null;
        if (prefs.get('autoCompile')) scheduleAutoCompile();
      })
      .catch((err) => {
        d.error = err;
        toast(`Could not save ${path}: ${err.message}`, 'error');
      })
      .finally(() => {
        d.saving = null;
        updateSaveStatus();
      });
    await d.saving;
  }

  async function flushAll() {
    if (openPath && docs.has(openPath)) docs.get(openPath).state = view.state;
    await Promise.all([...docs.keys()].map((p) => saveDoc(p)));
  }

  function isDirty() {
    for (const [p, d] of docs) {
      const state = p === openPath ? view.state : d.state;
      if (d.saving || d.timer || state.doc.toString() !== d.saved) return true;
    }
    return false;
  }

  function setSaveStatus(text) {
    saveStatus.textContent = text;
  }
  function updateSaveStatus() {
    const failed = [...docs.values()].some((d) => d.error);
    setSaveStatus(failed ? 'Save failed' : isDirty() ? 'Saving…' : 'All changes saved');
    saveStatus.classList.toggle('error', failed);
  }

  const beforeUnload = (e) => {
    if (isDirty()) {
      flushAll();
      e.preventDefault();
      e.returnValue = '';
    }
  };
  window.addEventListener('beforeunload', beforeUnload);

  // ---------------------------------------------------------------- compile
  function scheduleAutoCompile() {
    clearTimeout(autoTimer);
    autoTimer = setTimeout(() => compile(), 1200);
  }

  // A .tex file with its own \documentclass is a separate document (a CV next to a cover
  // letter, say): compile it while it is open. Chapters pulled in with \input fall back to
  // the main document.
  function compileTarget() {
    if (!openPath || openPath === project.mainFile || !/\.tex$/i.test(openPath)) return undefined;
    const text = view.state.doc.toString().replace(/(^|[^\\])%.*$/gm, '$1');
    return /\\documentclass\b/.test(text) ? openPath : undefined;
  }

  async function compile({ clean = false } = {}) {
    if (compiling) {
      compileQueued = true;
      return;
    }
    compiling = true;
    compileBtn.classList.add('busy');
    compileBtn.disabled = true;
    compileBtn.querySelector('span').textContent = 'Compiling…';
    try {
      await flushAll();
      const result = await api.compile(id, clean, compileTarget());
      lastResult = result;
      await showResult(result, { reload: true });
    } catch (err) {
      toast(err.message, 'error', 6000);
    } finally {
      compiling = false;
      compileBtn.classList.remove('busy');
      compileBtn.disabled = false;
      compileBtn.querySelector('span').textContent = 'Recompile';
      if (compileQueued) {
        compileQueued = false;
        compile();
      }
    }
  }

  async function showResult(result, { reload = true } = {}) {
    logPanel.setResult(result);
    tree.setProblems(result?.entries);
    applyDiagnostics();
    const c = result?.counts || {};
    logsBtn.querySelector('.count')?.remove();
    logsBtn.classList.remove('has-errors', 'has-warnings');
    if (c.errors) {
      logsBtn.append(h('span', { class: 'count error' }, String(c.errors)));
      logsBtn.classList.add('has-errors');
    } else if (c.warnings) {
      logsBtn.append(h('span', { class: 'count warning' }, String(c.warnings)));
      logsBtn.classList.add('has-warnings');
    }

    if (result?.pdf) {
      pdfEmpty.hidden = true;
      if (reload) {
        try {
          await viewer.load(api.pdfUrl(id));
        } catch (err) {
          toast(`Could not display PDF: ${err.message}`, 'error');
        }
      }
      if (result.status !== 'success' && reload && c.errors) logPanel.toggle(true);
    } else {
      viewer.clear();
      pdfEmpty.hidden = false;
      pdfEmpty.replaceChildren(
        icon(result ? 'alert' : 'file', 36),
        h('p', {}, result ? 'No PDF was produced.' : 'Not compiled yet.'),
        result ? button('View logs', { onClick: () => logPanel.toggle(true) }) : button('Compile', { icon: 'play', variant: 'primary', onClick: () => compile() }),
      );
      if (result) logPanel.toggle(true);
    }
  }

  function applyDiagnostics() {
    if (!openPath || !docs.has(openPath)) return;
    const entries = (lastResult?.entries || []).filter((e) => e.file === openPath);
    view.dispatch(diagnosticsFor(view.state, entries));
  }

  // ---------------------------------------------------------------- SyncTeX
  async function syncToPdf() {
    if (!openPath || !lastResult?.pdf) return toast('Compile the project first');
    const pos = view.state.selection.main.head;
    const line = view.state.doc.lineAt(pos);
    try {
      const boxes = await api.syncFromCode(id, openPath, line.number, pos - line.from);
      if (!boxes.length) return toast('No matching position in the PDF');
      if (workspace.dataset.layout === 'editor') setLayout(compact.matches ? 'pdf' : 'split');
      viewer.highlight(boxes);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function syncFromPdf(page, x, y) {
    try {
      const pos = await api.syncFromPdf(id, page, x.toFixed(2), y.toFixed(2));
      if (!pos?.file) return;
      if (workspace.dataset.layout === 'pdf') setLayout('split');
      await jumpTo(pos.file, pos.line);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  // ---------------------------------------------------------------- file actions
  const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
  const join = (dir, name) => (dir ? `${dir}/${name}` : name);

  async function newFile(dir) {
    const name = await prompt('New file', { label: dir ? `In ${dir}/` : 'File name', value: 'untitled.tex', okLabel: 'Create', selectStem: true });
    if (!name) return;
    const path = join(dir, name);
    if (files.some((f) => f.path === path)) return toast('A file with that name already exists', 'error');
    try {
      await api.writeFile(id, path, '');
      await refreshFiles();
      showEditor();
      openFile(path);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function newFolder(dir) {
    const name = await prompt('New folder', { label: dir ? `In ${dir}/` : 'Folder name', value: '', okLabel: 'Create' });
    if (!name) return;
    try {
      const path = join(dir, name);
      await api.createFolder(id, path);
      tree.expanded.add(path);
      await refreshFiles();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  let uploadDir = '';
  function pickUpload(dir) {
    uploadDir = dir;
    uploadInput.click();
  }
  uploadInput.addEventListener('change', () => {
    const fs = [...uploadInput.files];
    uploadInput.value = '';
    if (fs.length) uploadFiles(fs, uploadDir);
  });

  async function uploadFiles(list, dir) {
    const existing = list.filter((f) => files.some((x) => x.path === join(dir, f.name)));
    if (existing.length && !(await confirm('Replace files?', `${existing.map((f) => f.name).join(', ')} already exist${existing.length === 1 ? 's' : ''} and will be replaced.`, { okLabel: 'Replace' }))) return;
    try {
      toast(`Uploading ${list.length} file${list.length === 1 ? '' : 's'}…`);
      await api.upload(id, list, dir);
      for (const f of list) {
        const p = join(dir, f.name);
        docs.delete(p);
      }
      if (dir) tree.expanded.add(dir);
      await refreshFiles();
      // Re-open the current file if it was replaced
      if (openPath && !docs.has(openPath) && files.some((f) => f.path === openPath)) openFile(openPath);
      toast('Upload complete', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function renamePath(from, to) {
    if (!to || to === from) return;
    await flushAll();
    try {
      await api.move(id, from, to);
    } catch (err) {
      return toast(err.message, 'error');
    }
    const moved = (p) => p === from || p.startsWith(from + '/');
    const renamed = (p) => to + p.slice(from.length);
    let reopen = null;
    if (openPath && moved(openPath)) {
      reopen = renamed(openPath);
      openPath = null;
    }
    // Re-key cached documents. Their update listeners captured the old path, so rebuild them.
    for (const key of [...docs.keys()].filter(moved)) {
      const d = docs.get(key);
      docs.delete(key);
      docs.set(renamed(key), { ...d, state: makeState(d.state.doc.toString(), editorOpts(renamed(key))) });
    }
    for (const key of [...texts.keys()].filter(moved)) {
      texts.set(renamed(key), texts.get(key));
      texts.delete(key);
    }
    project = { ...project, ...(await api.getProject(id)) };
    tree.setMainFile(project.mainFile);
    await refreshFiles();
    if (reopen) await openFile(reopen);
  }

  async function moveInto(from, dir) {
    const name = from.split('/').pop();
    const to = join(dir, name);
    if (to === from || dir === from || dir.startsWith(from + '/')) return;
    await renamePath(from, to);
  }

  async function fileAction(action, node) {
    switch (action) {
      case 'newFile':
        return newFile(node.path);
      case 'newFolder':
        return newFolder(node.path);
      case 'upload':
        return pickUpload(node.path);
      case 'download': {
        const a = h('a', { href: api.fileUrl(id, node.path), download: node.name });
        document.body.append(a);
        a.click();
        a.remove();
        return;
      }
      case 'setMain':
        try {
          project = { ...project, ...(await api.updateProject(id, { mainFile: node.path })) };
          tree.setMainFile(project.mainFile);
          toast(`${node.path} is now the main document`, 'success');
        } catch (err) {
          toast(err.message, 'error');
        }
        return;
      case 'rename': {
        const to = await prompt(node.type === 'dir' ? 'Rename folder' : 'Rename file', {
          label: 'New path (use / to move into a folder)',
          value: node.path,
          okLabel: 'Rename',
          selectStem: node.type !== 'dir',
        });
        return renamePath(node.path, to);
      }
      case 'delete': {
        const what = node.type === 'dir' ? `the folder “${node.path}” and everything in it` : `“${node.path}”`;
        if (!(await confirm('Delete?', `This permanently deletes ${what}.`, { okLabel: 'Delete', danger: true }))) return;
        try {
          for (const key of [...docs.keys()]) {
            if (key === node.path || key.startsWith(node.path + '/')) {
              clearTimeout(docs.get(key).timer);
              docs.delete(key);
              texts.delete(key);
            }
          }
          await api.deletePath(id, node.path);
          const wasOpen = openPath && (openPath === node.path || openPath.startsWith(node.path + '/'));
          await refreshFiles();
          if (wasOpen) {
            openPath = null;
            const fallback = files.find((f) => f.path === project.mainFile) || files.find((f) => f.type === 'file' && f.text);
            if (fallback) openFile(fallback.path);
            else {
              view.setState(EditorState.create({ doc: '' }));
              filePathLabel.textContent = '';
            }
          }
        } catch (err) {
          toast(err.message, 'error');
        }
        return;
      }
    }
  }

  async function renameProject() {
    const name = await prompt('Rename project', { value: project.name, okLabel: 'Rename' });
    if (!name || name === project.name) return;
    try {
      project = { ...project, ...(await api.updateProject(id, { name })) };
      nameBtn.textContent = project.name;
      document.title = `${project.name} · Cuartilla`;
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  // ---------------------------------------------------------------- menus
  function showCompileMenu(anchor) {
    menu(
      [
        { heading: 'Compiler' },
        ...ENGINES.map(([value, label]) => ({
          label,
          checked: project.engine === value,
          onClick: async () => {
            try {
              project = { ...project, ...(await api.updateProject(id, { engine: value })) };
              toast(`Compiler set to ${label}`);
              compile();
            } catch (err) {
              toast(err.message, 'error');
            }
          },
        })),
        'separator',
        { label: 'Auto-compile on save', checked: prefs.get('autoCompile'), onClick: () => prefs.set('autoCompile', !prefs.get('autoCompile')) },
        'separator',
        { label: 'Recompile from scratch', icon: 'refresh', onClick: () => compile({ clean: true }) },
        { label: `Main document: ${project.mainFile}`, disabled: true },
      ],
      anchor,
    );
  }

  function showSettingsMenu(anchor) {
    anchor.dataset.align = 'right';
    const theme = prefs.get('theme');
    const size = prefs.get('fontSize');
    menu(
      [
        { heading: 'Theme' },
        ...['system', 'light', 'dark'].map((t) => ({ label: t[0].toUpperCase() + t.slice(1), checked: theme === t, onClick: () => (prefs.set('theme', t), applyTheme()) })),
        'separator',
        { heading: `Font size · ${size}px` },
        { label: 'Larger', icon: 'zoomIn', disabled: size >= 24, onClick: () => prefs.set('fontSize', size + 1) },
        { label: 'Smaller', icon: 'zoomOut', disabled: size <= 10, onClick: () => prefs.set('fontSize', size - 1) },
        'separator',
        { heading: 'Editor' },
        { label: 'Vim key bindings', checked: prefs.get('keymap') === 'vim', onClick: () => prefs.set('keymap', prefs.get('keymap') === 'vim' ? 'default' : 'vim') },
        { label: 'Word wrap', checked: prefs.get('wrap'), onClick: () => prefs.set('wrap', !prefs.get('wrap')) },
        { label: 'Browser spell check', checked: prefs.get('spellcheck'), onClick: () => prefs.set('spellcheck', !prefs.get('spellcheck')) },
        'separator',
        { label: 'Keyboard shortcuts', icon: 'list', onClick: showShortcuts },
        session.authEnabled
          ? {
              label: 'Sign out',
              icon: 'logout',
              onClick: async () => {
                await flushAll();
                await api.logout();
                location.href = '/login.html';
              },
            }
          : null,
      ].filter(Boolean),
      anchor,
    );
  }

  function showZoomMenu(anchor) {
    menu(
      [
        { label: 'Fit width', checked: viewer.zoomMode === 'fit-width', onClick: () => viewer.applyZoom('fit-width') },
        { label: 'Fit page', checked: viewer.zoomMode === 'fit-page', onClick: () => viewer.applyZoom('fit-page') },
        'separator',
        ...[0.5, 0.75, 1, 1.25, 1.5, 2].map((z) => ({ label: `${z * 100}%`, checked: viewer.zoomMode === z, onClick: () => viewer.applyZoom(z) })),
      ],
      anchor,
    );
  }

  function showShortcuts() {
    const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';
    const rows = [
      [`${mod}+Enter`, 'Recompile'],
      [`${mod}+S`, 'Save and recompile'],
      [`${mod}+Alt+J`, 'Show cursor position in PDF'],
      ['Double-click PDF', 'Jump to source'],
      [`${mod}+F`, 'Find / replace'],
      [`${mod}+/`, 'Toggle comment'],
      [`${mod}+B / ${mod}+I`, 'Bold / italic'],
      ['Ctrl+Space', 'Autocomplete'],
      [`${mod}+wheel`, 'Zoom PDF'],
    ];
    dialog({
      title: 'Keyboard shortcuts',
      body: h('table', { class: 'shortcuts' }, h('tbody', {}, rows.map(([k, v]) => h('tr', {}, h('td', {}, h('kbd', {}, k)), h('td', {}, v))))),
      actions: [{ label: 'Close', variant: 'primary', submit: true }],
    });
  }

  // Apply preference changes to the live editor (and to cached states lazily).
  const offPrefs = prefs.on((key, value) => {
    const effects = [];
    if (key === 'fontSize') effects.push(compartments.fontSize.reconfigure(fontSizeTheme(value)));
    if (key === 'wrap') effects.push(compartments.wrap.reconfigure(value ? EditorView.lineWrapping : []));
    if (key === 'keymap') effects.push(compartments.keymap.reconfigure(value === 'vim' ? vim() : []));
    if (key === 'spellcheck') effects.push(compartments.spellcheck.reconfigure(EditorView.contentAttributes.of({ spellcheck: value ? 'true' : 'false' })));
    if (!effects.length) return;
    view.dispatch({ effects });
    for (const [p, d] of docs) {
      if (p !== openPath) d.state = d.state.update({ effects }).state;
    }
  });

  // ---------------------------------------------------------------- outline & project index
  let outlineTimer = null;
  function scheduleOutline() {
    clearTimeout(outlineTimer);
    outlineTimer = setTimeout(updateOutline, 300);
  }

  function updateOutline() {
    if (!openPath || !isText(openPath)) return outlineList.replaceChildren();
    const doc = view.state.doc;
    const cursorLine = doc.lineAt(view.state.selection.main.head).number;
    const items = [];
    const levels = { part: 0, chapter: 1, section: 2, subsection: 3, subsubsection: 4, paragraph: 5 };
    const re = /^[^%]*?\\(part|chapter|section|subsection|subsubsection|paragraph)\*?\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/;
    for (let i = 1; i <= doc.lines; i++) {
      const m = re.exec(doc.line(i).text);
      if (m) items.push({ level: levels[m[1]], title: m[2].trim() || '(untitled)', line: i });
    }
    if (!items.length) {
      outlineList.replaceChildren(h('li', { class: 'muted outline-empty' }, 'No sections in this file'));
      return;
    }
    const min = Math.min(...items.map((i) => i.level));
    let current = null;
    for (const it of items) if (it.line <= cursorLine) current = it;
    outlineList.replaceChildren(
      ...items.map((it) =>
        h(
          'li',
          {},
          h(
            'button',
            {
              type: 'button',
              class: `outline-item ${it === current ? 'current' : ''}`,
              style: { paddingLeft: `${10 + (it.level - min) * 12}px` },
              onclick: () => {
                showEditor();
                goToLine(it.line);
              },
            },
            it.title,
          ),
        ),
      ),
    );
  }

  function getProjectIndex() {
    if (indexCache) return indexCache;
    const labels = [];
    const cites = [];
    const commands = new Set();
    for (const [path, text] of texts) {
      if (/\.bib$/i.test(path)) {
        const re = /@(\w+)\s*\{\s*([^,\s]+)\s*,([\s\S]*?)(?=\n\s*@|$)/g;
        let m;
        while ((m = re.exec(text))) {
          if (/^(comment|string|preamble)$/i.test(m[1])) continue;
          const title = /title\s*=\s*[{"](.+?)[}"]\s*,?\s*$/im.exec(m[3])?.[1]?.replace(/[{}]/g, '');
          cites.push({ key: m[2], title: title ? title.slice(0, 60) : m[1] });
        }
      } else {
        for (const m of text.matchAll(/\\label\{([^}]+)\}/g)) labels.push({ key: m[1], file: path });
        for (const m of text.matchAll(/\\(?:re)?newcommand\*?\s*\{?\\([a-zA-Z@]+)/g)) commands.add(`\\${m[1]}`);
        for (const m of text.matchAll(/\\(?:DeclareMathOperator|def)\*?\s*\{?\\([a-zA-Z@]+)/g)) commands.add(`\\${m[1]}`);
        for (const m of text.matchAll(/\\bibitem(?:\[[^\]]*\])?\{([^}]+)\}/g)) cites.push({ key: m[1], title: 'bibitem' });
      }
    }
    indexCache = { labels, cites, commands: [...commands], files: files.filter((f) => f.type === 'file').map((f) => f.path) };
    return indexCache;
  }

  async function loadIndexTexts() {
    const wanted = files.filter((f) => f.type === 'file' && INDEXED.test(f.path) && f.size < 2_000_000 && !texts.has(f.path));
    await Promise.all(
      wanted.map(async (f) => {
        try {
          const t = await api.readFile(id, f.path);
          if (!texts.has(f.path)) texts.set(f.path, t);
        } catch {}
      }),
    );
    indexCache = null;
  }

  // ---------------------------------------------------------------- keyboard (outside the editor)
  const onKey = (e) => {
    if (e.defaultPrevented) return; // already handled by the editor
    const mod = e.metaKey || e.ctrlKey;
    if (mod && (e.key === 'Enter' || e.key === 's')) {
      e.preventDefault();
      compile();
    }
  };
  document.addEventListener('keydown', onKey);

  // ---------------------------------------------------------------- start up
  tree.setMainFile(project.mainFile);
  tree.setEntries(files);
  const last = prefs.get(`last:${id}`);
  const first = [last, project.mainFile].find((p) => p && files.some((f) => f.path === p)) || files.find((f) => f.type === 'file' && f.text)?.path;
  if (first) await openFile(first);
  loadIndexTexts();
  setSaveStatus('All changes saved');

  if (lastResult?.pdf) await showResult(lastResult, { reload: true });
  else compile();

  return {
    async canLeave() {
      await flushAll();
      return true;
    },
    destroy() {
      destroyed = true;
      clearTimeout(autoTimer);
      clearTimeout(outlineTimer);
      for (const d of docs.values()) clearTimeout(d.timer);
      window.removeEventListener('beforeunload', beforeUnload);
      document.removeEventListener('keydown', onKey);
      compact.removeEventListener('change', restoreLayout);
      offPrefs();
      viewer.destroy();
      view.destroy();
    },
  };
}

