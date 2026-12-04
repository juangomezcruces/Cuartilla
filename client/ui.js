// Small DOM helpers: element builder, icons, dialogs, toasts, menus.

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'html') el.innerHTML = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

const PATHS = {
  file: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z M14 3v5h5',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  folderOpen: 'M3 7a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v1H7.5a2 2 0 0 0-1.9 1.4L3 18z M3 18l2.6-6.6A2 2 0 0 1 7.5 10H21l-2.4 7.2a2 2 0 0 1-1.9 1.3H3',
  image: 'M4 5h16v14H4z M4 16l5-5 4 4 2-2 5 5 M15 9.5a1.5 1.5 0 1 0 0-.01',
  plus: 'M12 5v14 M5 12h14',
  filePlus: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z M14 3v5h5 M12 11v6 M9 14h6',
  folderPlus: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z M12 10v6 M9 13h6',
  upload: 'M12 16V4 M7 9l5-5 5 5 M4 20h16',
  download: 'M12 4v12 M7 11l5 5 5-5 M4 20h16',
  play: 'M7 4l13 8-13 8z',
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7 M20 4v7h-7',
  trash: 'M4 7h16 M10 11v6 M14 11v6 M6 7l1 13h10l1-13 M9 7V4h6v3',
  edit: 'M4 20h4L19 9l-4-4L4 16z M14 6l4 4',
  copy: 'M9 9h11v11H9z M5 15H4V4h11v1',
  more: 'M5 12h.01 M12 12h.01 M19 12h.01',
  chevronRight: 'M9 6l6 6-6 6',
  chevronDown: 'M6 9l6 6 6-6',
  chevronLeft: 'M15 6l-6 6 6 6',
  back: 'M19 12H5 M11 6l-6 6 6 6',
  zoomIn: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z M20 20l-4-4 M11 8v6 M8 11h6',
  zoomOut: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z M20 20l-4-4 M8 11h6',
  fitWidth: 'M4 6v12 M20 6v12 M8 12h8 M10 9l-3 3 3 3 M14 9l3 3-3 3',
  settings: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  moon: 'M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z M12 2v2 M12 20v2 M4.9 4.9l1.4 1.4 M17.7 17.7l1.4 1.4 M2 12h2 M20 12h2 M4.9 19.1l1.4-1.4 M17.7 6.3l1.4-1.4',
  logs: 'M4 6h16 M4 12h16 M4 18h10',
  close: 'M6 6l12 12 M18 6L6 18',
  star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z',
  arrowRight: 'M5 12h14 M13 6l6 6-6 6',
  arrowLeft: 'M19 12H5 M11 6l-6 6 6 6',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z M20 20l-4-4',
  logout: 'M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3 M10 17l5-5-5-5 M15 12H4',
  list: 'M9 6h11 M9 12h11 M9 18h11 M4 6h.01 M4 12h.01 M4 18h.01',
  alert: 'M12 3l10 18H2z M12 10v4 M12 17.5v.01',
  check: 'M5 12l5 5 9-10',
  zip: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z M14 3v5h5 M10 5h1 M10 8h1 M10 11h1 M10 14h1v3h-1z',
};

export function icon(name, size = 16) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('icon');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', PATHS[name] || PATHS.file);
  svg.append(p);
  return svg;
}

export function button(label, { icon: ic, onClick, variant = '', title, ...rest } = {}) {
  return h(
    'button',
    { type: 'button', class: `btn ${variant}`.trim(), title, onclick: onClick, ...rest },
    ic ? icon(ic) : null,
    label ? h('span', {}, label) : null,
  );
}

export function iconButton(ic, title, onClick, extra = {}) {
  return h('button', { type: 'button', class: `icon-btn ${extra.class || ''}`.trim(), title, 'aria-label': title, onclick: onClick, ...extra }, icon(ic));
}

// ---------- toasts ----------
let toastHost;
export function toast(message, kind = 'info', ms = 3500) {
  toastHost ??= document.body.appendChild(h('div', { class: 'toasts', role: 'status', 'aria-live': 'polite' }));
  const t = h('div', { class: `toast ${kind}` }, message);
  toastHost.append(t);
  setTimeout(() => {
    t.classList.add('out');
    setTimeout(() => t.remove(), 300);
  }, ms);
}

// ---------- dialogs ----------
export function dialog({ title, body, actions = [], onClose, wide = false }) {
  const dlg = h('dialog', { class: `dialog ${wide ? 'wide' : ''}` });
  const close = (v) => {
    dlg.close();
    dlg.remove();
    onClose?.(v);
  };
  const footer = h(
    'div',
    { class: 'dialog-actions' },
    actions.map((a) =>
      h(
        'button',
        {
          type: a.submit ? 'submit' : 'button',
          class: `btn ${a.variant || ''}`,
          onclick: a.submit ? undefined : () => (a.onClick ? a.onClick(close) : close(a.value)),
        },
        a.label,
      ),
    ),
  );
  const form = h('form', { method: 'dialog' }, h('h2', {}, title), h('div', { class: 'dialog-body' }, body), footer);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const submit = actions.find((a) => a.submit);
    if (submit?.onClick) submit.onClick(close);
    else close(submit?.value ?? true);
  });
  dlg.append(form);
  dlg.addEventListener('cancel', (e) => {
    e.preventDefault();
    close(null);
  });
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) close(null);
  });
  document.body.append(dlg);
  dlg.showModal();
  return { dlg, close };
}

export function prompt(title, { label = '', value = '', placeholder = '', okLabel = 'OK', selectStem = false } = {}) {
  return new Promise((resolve) => {
    const input = h('input', { type: 'text', class: 'input', value, placeholder, 'aria-label': label || title, required: true });
    const body = h('label', { class: 'field' }, label ? h('span', {}, label) : null, input);
    dialog({
      title,
      body,
      actions: [
        { label: 'Cancel', value: null },
        { label: okLabel, variant: 'primary', submit: true, onClick: (close) => close(input.value.trim() || null) },
      ],
      onClose: resolve,
    });
    setTimeout(() => {
      input.focus();
      const dot = value.lastIndexOf('.');
      const slash = value.lastIndexOf('/');
      if (selectStem && dot > slash + 1) input.setSelectionRange(slash + 1, dot);
      else input.select();
    });
  });
}

export function confirm(title, message, { okLabel = 'OK', danger = false } = {}) {
  return new Promise((resolve) => {
    dialog({
      title,
      body: h('p', {}, message),
      actions: [
        { label: 'Cancel', value: false },
        { label: okLabel, variant: danger ? 'danger' : 'primary', submit: true, value: true },
      ],
      onClose: (v) => resolve(Boolean(v)),
    });
  });
}

// ---------- popup menus ----------
let openMenu = null;
export function closeMenu() {
  openMenu?.remove();
  openMenu = null;
}
document.addEventListener('mousedown', (e) => {
  if (openMenu && !openMenu.contains(e.target)) closeMenu();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeMenu();
});

/**
 * items: [{label, icon, onClick, danger, checked, disabled} | 'separator' | {heading}]
 * anchor: element (menu opens below it) or {x, y}
 */
export function menu(items, anchor) {
  closeMenu();
  const m = h(
    'div',
    { class: 'menu', role: 'menu' },
    items.map((it) => {
      if (it === 'separator') return h('div', { class: 'menu-sep', role: 'separator' });
      if (it.heading) return h('div', { class: 'menu-heading' }, it.heading);
      return h(
        'button',
        {
          type: 'button',
          role: 'menuitem',
          class: `menu-item ${it.danger ? 'danger' : ''}`,
          disabled: it.disabled,
          onclick: () => {
            closeMenu();
            it.onClick?.();
          },
        },
        h('span', { class: 'menu-check' }, it.checked ? icon('check', 14) : it.icon ? icon(it.icon, 14) : null),
        h('span', {}, it.label),
      );
    }),
  );
  document.body.append(m);
  const r = anchor instanceof Element ? anchor.getBoundingClientRect() : { left: anchor.x, bottom: anchor.y, right: anchor.x };
  const mw = m.offsetWidth;
  const mh = m.offsetHeight;
  let left = anchor instanceof Element && anchor.dataset.align === 'right' ? r.right - mw : r.left;
  left = Math.max(8, Math.min(left, innerWidth - mw - 8));
  let top = r.bottom + 4;
  if (top + mh > innerHeight - 8) top = Math.max(8, (anchor instanceof Element ? r.top : r.bottom) - mh - 4);
  m.style.left = `${left}px`;
  m.style.top = `${top}px`;
  openMenu = m;
  m.querySelector('button:not([disabled])')?.focus();
  return m;
}

export function timeAgo(iso) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  const units = [
    [60, 'minute'],
    [24, 'hour'],
    [7, 'day'],
    [4.35, 'week'],
    [12, 'month'],
    [Infinity, 'year'],
  ];
  let v = s / 60;
  for (let i = 0; i < units.length; i++) {
    const [n, name] = units[i];
    if (v < n) {
      const r = Math.floor(v);
      return `${r} ${name}${r === 1 ? '' : 's'} ago`;
    }
    v /= n;
  }
  return new Date(iso).toLocaleDateString();
}

export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

// ---------- persisted preferences ----------
const PREFS_KEY = 'cuartilla:prefs';
const DEFAULT_PREFS = { theme: 'system', fontSize: 14, keymap: 'default', wrap: true, spellcheck: false, autoCompile: false };
export const prefs = (() => {
  let v = { ...DEFAULT_PREFS };
  try {
    v = { ...v, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') };
  } catch {}
  const listeners = new Set();
  return {
    get: (k) => v[k],
    set(k, val) {
      v[k] = val;
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(v));
      } catch {}
      listeners.forEach((fn) => fn(k, val));
    },
    on: (fn) => (listeners.add(fn), () => listeners.delete(fn)),
  };
})();

export function applyTheme() {
  const t = prefs.get('theme');
  const dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  return dark;
}
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', applyTheme);
