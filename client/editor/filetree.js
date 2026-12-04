// Project file tree with context menus, drag-to-move and drop-to-upload.
import { h, icon, menu } from '../ui.js';

const IMAGE_RE = /\.(png|jpe?g|gif|svg|webp|bmp)$/i;

function fileIcon(path) {
  return IMAGE_RE.test(path) ? 'image' : 'file';
}

/**
 * opts: {
 *   onOpen(path), onAction(action, entry, extra), onUpload(files, dir), onMove(from, toDir)
 * }
 */
export class FileTree {
  constructor(container, opts) {
    this.container = container;
    this.opts = opts;
    this.entries = [];
    this.expanded = new Set();
    this.active = null;
    this.mainFile = null;
    this.errorsByFile = new Map();

    this.root = h('div', { class: 'tree', role: 'tree', 'aria-label': 'Project files' });
    container.append(this.root);

    // Drops on empty space go to the project root.
    this.bindDrop(this.root, '');
  }

  setEntries(entries) {
    this.entries = entries;
    // Expand folders that contain the active file
    if (this.active) this.revealPath(this.active);
    this.render();
  }

  setActive(path) {
    this.active = path;
    if (path) this.revealPath(path);
    this.render();
  }

  setMainFile(path) {
    this.mainFile = path;
    this.render();
  }

  setProblems(entries) {
    this.errorsByFile = new Map();
    for (const e of entries || []) {
      if (!e.file || e.level !== 'error') continue;
      this.errorsByFile.set(e.file, (this.errorsByFile.get(e.file) || 0) + 1);
    }
    this.render();
  }

  revealPath(path) {
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i++) this.expanded.add(parts.slice(0, i).join('/'));
  }

  buildTree() {
    const root = { name: '', path: '', type: 'dir', children: [] };
    const dirs = new Map([['', root]]);
    const ensureDir = (path) => {
      if (dirs.has(path)) return dirs.get(path);
      const parentPath = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '';
      const parent = ensureDir(parentPath);
      const node = { name: path.split('/').pop(), path, type: 'dir', children: [] };
      parent.children.push(node);
      dirs.set(path, node);
      return node;
    };
    for (const e of this.entries) {
      if (e.type === 'dir') ensureDir(e.path);
    }
    for (const e of this.entries) {
      if (e.type !== 'file') continue;
      const parentPath = e.path.includes('/') ? e.path.slice(0, e.path.lastIndexOf('/')) : '';
      ensureDir(parentPath).children.push({ ...e, name: e.path.split('/').pop() });
    }
    const sort = (n) => {
      n.children.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name, undefined, { numeric: true }) : a.type === 'dir' ? -1 : 1));
      n.children.forEach((c) => c.type === 'dir' && sort(c));
    };
    sort(root);
    return root;
  }

  render() {
    const tree = this.buildTree();
    const rows = [];
    const walk = (node, depth) => {
      for (const child of node.children) {
        rows.push(this.renderRow(child, depth));
        if (child.type === 'dir' && this.expanded.has(child.path)) walk(child, depth + 1);
      }
    };
    walk(tree, 0);
    if (!rows.length) rows.push(h('p', { class: 'muted tree-empty' }, 'No files'));
    this.root.replaceChildren(...rows);
  }

  renderRow(node, depth) {
    const isDir = node.type === 'dir';
    const open = isDir && this.expanded.has(node.path);
    const errors = !isDir ? this.errorsByFile.get(node.path) : [...this.errorsByFile.keys()].some((f) => f.startsWith(node.path + '/'));
    const row = h(
      'div',
      {
        class: `tree-row ${this.active === node.path ? 'active' : ''} ${isDir ? 'dir' : 'file'}`,
        role: 'treeitem',
        'aria-expanded': isDir ? String(open) : undefined,
        'aria-selected': String(this.active === node.path),
        tabindex: '0',
        draggable: 'true',
        style: { paddingLeft: `${8 + depth * 14}px` },
        title: node.path,
        onclick: () => {
          if (isDir) {
            if (open) this.expanded.delete(node.path);
            else this.expanded.add(node.path);
            this.render();
          } else {
            this.opts.onOpen(node.path);
          }
        },
        onkeydown: (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            row.click();
          } else if (e.key === 'F2') {
            this.opts.onAction('rename', node);
          } else if (e.key === 'Delete') {
            this.opts.onAction('delete', node);
          } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const all = [...this.root.querySelectorAll('.tree-row')];
            const i = all.indexOf(row);
            all[e.key === 'ArrowDown' ? i + 1 : i - 1]?.focus();
          }
        },
        oncontextmenu: (e) => {
          e.preventDefault();
          this.showMenu(node, { x: e.clientX, y: e.clientY });
        },
        ondragstart: (e) => {
          e.dataTransfer.setData('application/x-cuartilla-path', node.path);
          e.dataTransfer.effectAllowed = 'move';
        },
      },
      isDir ? h('span', { class: 'tree-chevron' }, icon(open ? 'chevronDown' : 'chevronRight', 14)) : h('span', { class: 'tree-chevron' }),
      icon(isDir ? (open ? 'folderOpen' : 'folder') : fileIcon(node.path), 16),
      h('span', { class: 'tree-name' }, node.name),
      this.mainFile === node.path ? h('span', { class: 'tree-badge main', title: 'Main document' }, icon('star', 12)) : null,
      errors ? h('span', { class: 'tree-badge error', title: 'Has errors' }) : null,
      h(
        'button',
        {
          type: 'button',
          class: 'tree-more',
          title: 'Actions',
          'aria-label': `Actions for ${node.name}`,
          onclick: (e) => {
            e.stopPropagation();
            this.showMenu(node, e.currentTarget);
          },
        },
        icon('more', 14),
      ),
    );
    if (isDir) this.bindDrop(row, node.path);
    else this.bindDrop(row, node.path.includes('/') ? node.path.slice(0, node.path.lastIndexOf('/')) : '');
    return row;
  }

  showMenu(node, anchor) {
    const isDir = node.type === 'dir';
    const items = [];
    if (isDir) {
      items.push(
        { label: 'New file here', icon: 'filePlus', onClick: () => this.opts.onAction('newFile', node) },
        { label: 'New folder here', icon: 'folderPlus', onClick: () => this.opts.onAction('newFolder', node) },
        { label: 'Upload here', icon: 'upload', onClick: () => this.opts.onAction('upload', node) },
        'separator',
      );
    } else {
      if (/\.tex$/i.test(node.path) && this.mainFile !== node.path) {
        items.push({ label: 'Set as main document', icon: 'star', onClick: () => this.opts.onAction('setMain', node) });
      }
      items.push({ label: 'Download', icon: 'download', onClick: () => this.opts.onAction('download', node) });
    }
    items.push(
      { label: 'Rename / move', icon: 'edit', onClick: () => this.opts.onAction('rename', node) },
      { label: 'Delete', icon: 'trash', danger: true, onClick: () => this.opts.onAction('delete', node) },
    );
    menu(items, anchor);
  }

  bindDrop(el, dir) {
    el.addEventListener('dragover', (e) => {
      const types = [...e.dataTransfer.types];
      if (!types.includes('Files') && !types.includes('application/x-cuartilla-path')) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = types.includes('Files') ? 'copy' : 'move';
      el.classList.add('drop-target');
    });
    el.addEventListener('dragleave', () => el.classList.remove('drop-target'));
    el.addEventListener('drop', (e) => {
      el.classList.remove('drop-target');
      const moved = e.dataTransfer.getData('application/x-cuartilla-path');
      if (moved) {
        e.preventDefault();
        e.stopPropagation();
        this.opts.onMove(moved, dir);
        return;
      }
      if (e.dataTransfer.files?.length) {
        e.preventDefault();
        e.stopPropagation();
        this.opts.onUpload([...e.dataTransfer.files], dir);
      }
    });
  }
}

export { IMAGE_RE };
