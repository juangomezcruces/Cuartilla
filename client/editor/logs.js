// Compile log panel: parsed errors/warnings plus the raw log.
import { h, icon, iconButton } from '../ui.js';

const LEVEL_LABEL = { error: 'Error', warning: 'Warning', typesetting: 'Typesetting' };

export class LogPanel {
  /**
   * opts: { onJump(file, line), onClose(), loadRawLog(): Promise<string>, onClearCache() }
   */
  constructor(container, opts) {
    this.opts = opts;
    this.result = null;
    this.showRaw = false;
    this.filter = 'all';
    this.el = h('section', { class: 'log-panel', hidden: true, 'aria-label': 'Compile logs' });
    container.append(this.el);
  }

  get open() {
    return !this.el.hidden;
  }

  toggle(force) {
    this.el.hidden = force === undefined ? !this.el.hidden : !force;
    if (!this.el.hidden) this.render();
  }

  setResult(result) {
    this.result = result;
    this.rawCache = null;
    if (this.open) this.render();
  }

  async render() {
    const r = this.result;
    const entries = r?.entries || [];
    const counts = r?.counts || { errors: 0, warnings: 0, typesetting: 0 };
    const tab = (id, label, n) =>
      h(
        'button',
        {
          type: 'button',
          class: `log-tab ${this.filter === id && !this.showRaw ? 'active' : ''}`,
          onclick: () => {
            this.filter = id;
            this.showRaw = false;
            this.render();
          },
        },
        label,
        n !== undefined ? h('span', { class: `count ${id}` }, String(n)) : null,
      );

    const head = h(
      'div',
      { class: 'log-head' },
      h(
        'div',
        { class: 'log-tabs', role: 'tablist' },
        tab('all', 'All', entries.length),
        tab('error', 'Errors', counts.errors),
        tab('warning', 'Warnings', counts.warnings),
        tab('typesetting', 'Typesetting', counts.typesetting),
        h(
          'button',
          {
            type: 'button',
            class: `log-tab ${this.showRaw ? 'active' : ''}`,
            onclick: () => {
              this.showRaw = true;
              this.render();
            },
          },
          'Raw log',
        ),
      ),
      h('div', { class: 'spacer' }),
      h('button', { type: 'button', class: 'btn small ghost', onclick: () => this.opts.onClearCache(), title: 'Delete auxiliary files and recompile from scratch' }, icon('refresh', 14), h('span', {}, 'Clear cache & recompile')),
      iconButton('close', 'Close logs', () => this.opts.onClose()),
    );

    let body;
    if (!r) {
      body = h('p', { class: 'muted pad' }, 'Compile the project to see its log.');
    } else if (this.showRaw) {
      body = h('pre', { class: 'raw-log' }, 'Loading…');
      (async () => {
        try {
          this.rawCache ??= await this.opts.loadRawLog();
          body.textContent = this.rawCache || '(empty log)';
        } catch (err) {
          body.textContent = `Could not load log: ${err.message}`;
        }
      })();
    } else {
      const shown = entries.filter((e) => this.filter === 'all' || e.level === this.filter);
      const order = { error: 0, warning: 1, typesetting: 2 };
      shown.sort((a, b) => order[a.level] - order[b.level]);
      body = shown.length
        ? h('ul', { class: 'log-list' }, shown.map((e) => this.renderEntry(e)))
        : h(
            'div',
            { class: 'log-empty' },
            icon('check', 20),
            h('p', {}, r.status === 'success' && this.filter === 'all' ? 'No errors or warnings. Nice.' : 'Nothing here.'),
          );
    }
    const summary = r
      ? h(
          'p',
          { class: `log-summary ${r.status}` },
          {
            success: 'Compiled successfully',
            error: 'Compiled with errors',
            failure: 'Compilation failed: no PDF was produced',
            timeout: 'Compilation timed out',
          }[r.status] || r.status,
          h('span', { class: 'muted' }, ` · ${r.engine} · ${(r.duration / 1000).toFixed(1)} s`),
        )
      : null;
    this.el.replaceChildren(head, h('div', { class: 'log-body' }, summary, body));
  }

  renderEntry(e) {
    const loc = e.file ? `${e.file}${e.line ? `, line ${e.line}` : ''}` : e.rawFile || '';
    const jump = e.file ? () => this.opts.onJump(e.file, e.line || 1) : null;
    return h(
      'li',
      { class: `log-entry ${e.level}` },
      h(
        'button',
        { type: 'button', class: 'log-entry-head', disabled: !jump, onclick: jump, title: jump ? 'Go to source' : undefined },
        h('span', { class: `level-badge ${e.level}` }, LEVEL_LABEL[e.level] || e.level),
        h('span', { class: 'log-message' }, e.message),
        loc ? h('span', { class: 'log-loc' }, loc) : null,
      ),
      e.context ? h('pre', { class: 'log-context' }, e.context) : null,
    );
  }
}
