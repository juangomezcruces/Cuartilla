// A small continuous-scroll PDF viewer built on pdf.js.
import * as pdfjs from 'pdfjs-dist';

pdfjs.GlobalWorkerOptions.workerSrc = '/build/pdf.worker.min.mjs';

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 5;

export class PdfViewer {
  /**
   * @param {HTMLElement} container scrollable element the pages are placed in
   * @param {{ onDoubleClick?: (page:number, x:number, y:number) => void, onState?: (s) => void }} opts
   */
  constructor(container, opts = {}) {
    this.container = container;
    this.opts = opts;
    this.doc = null;
    this.pages = []; // { el, canvasWrap, width, height, rendered, renderTask, textLayer }
    this.zoomMode = 'fit-width'; // or 'fit-page' or a number
    this.scale = 1;
    this.loadToken = 0;

    this.pagesEl = document.createElement('div');
    this.pagesEl.className = 'pdf-pages';
    container.append(this.pagesEl);

    this.observer = new IntersectionObserver((entries) => this.onIntersect(entries), {
      root: container,
      rootMargin: '600px 0px',
    });

    this.resizeObserver = new ResizeObserver(() => {
      if (!container.clientWidth) return; // hidden
      clearTimeout(this.resizeTimer);
      this.resizeTimer = setTimeout(() => {
        if (typeof this.zoomMode === 'string' && this.doc) this.applyZoom(this.zoomMode, { keepPosition: true });
      }, 120);
    });
    this.resizeObserver.observe(container);

    container.addEventListener('scroll', () => this.emitState(), { passive: true });
    container.addEventListener('dblclick', (e) => this.handleDblClick(e));
    container.addEventListener(
      'wheel',
      (e) => {
        if (!(e.ctrlKey || e.metaKey) || !this.doc) return;
        e.preventDefault();
        const factor = Math.exp(-e.deltaY * 0.0025);
        this.zoomTo(this.scale * factor, { clientX: e.clientX, clientY: e.clientY });
      },
      { passive: false },
    );
  }

  get pageCount() {
    return this.doc?.numPages || 0;
  }

  /** Load (or reload) a PDF while keeping the reader's place. */
  async load(url) {
    const token = ++this.loadToken;
    const position = this.doc ? this.getPosition() : null;
    const task = pdfjs.getDocument({ url, isEvalSupported: false, enableXfa: false });
    let doc;
    try {
      doc = await task.promise;
    } catch (err) {
      if (token === this.loadToken) throw err;
      return;
    }
    if (token !== this.loadToken) {
      doc.destroy();
      return;
    }

    const sizes = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const vp = page.getViewport({ scale: 1 });
      sizes.push({ page, width: vp.width, height: vp.height });
    }
    if (token !== this.loadToken) {
      doc.destroy();
      return;
    }

    const old = this.doc;
    this.doc = doc;
    if (this.container.clientWidth || typeof this.zoomMode === 'number') this.scale = this.computeScale(this.zoomMode, sizes);

    const newPages = sizes.map((s, i) => this.makePage(s, i + 1));
    const fragment = document.createDocumentFragment();
    newPages.forEach((p) => fragment.append(p.el));

    // Pre-render the pages that will be visible so the swap does not flash.
    const targetTop = position ? this.offsetForPosition(position, newPages) : 0;
    const visible = this.pagesInRange(newPages, targetTop, targetTop + this.container.clientHeight);
    await Promise.all(visible.map((p) => this.renderPage(p).catch(() => {})));
    if (token !== this.loadToken) return;

    this.pages.forEach((p) => {
      this.observer.unobserve(p.el);
      p.renderTask?.cancel();
    });
    this.pagesEl.replaceChildren(fragment);
    this.pages = newPages;
    this.container.scrollTop = targetTop;
    if (position) this.container.scrollLeft = position.left;
    this.pages.forEach((p) => this.observer.observe(p.el));
    old?.destroy();
    this.emitState();
  }

  clear() {
    this.loadToken++;
    this.pages.forEach((p) => {
      this.observer.unobserve(p.el);
      p.renderTask?.cancel();
    });
    this.pages = [];
    this.pagesEl.replaceChildren();
    this.doc?.destroy();
    this.doc = null;
    this.emitState();
  }

  destroy() {
    this.clear();
    this.observer.disconnect();
    this.resizeObserver.disconnect();
  }

  makePage(size, number) {
    const el = document.createElement('div');
    el.className = 'pdf-page';
    el.dataset.page = String(number);
    const canvasWrap = document.createElement('div');
    canvasWrap.className = 'pdf-canvas-wrap';
    el.append(canvasWrap);
    const page = { el, canvasWrap, number, pdfPage: size.page, width: size.width, height: size.height, rendered: false, renderedScale: 0 };
    this.sizePage(page);
    return page;
  }

  sizePage(p) {
    p.el.style.width = `${Math.floor(p.width * this.scale)}px`;
    p.el.style.height = `${Math.floor(p.height * this.scale)}px`;
    p.el.style.setProperty('--scale-factor', String(this.scale));
  }

  computeScale(mode, sizes = this.pages) {
    if (typeof mode === 'number') return mode;
    if (!sizes.length) return 1;
    const maxW = Math.max(...sizes.map((s) => s.width));
    const availW = Math.max(100, this.container.clientWidth - 32);
    if (mode === 'fit-page') {
      const first = sizes[0];
      const availH = Math.max(100, this.container.clientHeight - 24);
      return Math.min(availW / maxW, availH / first.height);
    }
    return availW / maxW;
  }

  pagesInRange(pages, top, bottom) {
    // Pages are laid out vertically with a 12px gap and 12px padding.
    let y = 12;
    const out = [];
    for (const p of pages) {
      const h = Math.floor(p.height * this.scale);
      if (y + h >= top && y <= bottom) out.push(p);
      y += h + 12;
      if (y > bottom) break;
    }
    return out;
  }

  onIntersect(entries) {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const page = this.pages.find((p) => p.el === entry.target);
      if (page && page.renderedScale !== this.scale) this.renderPage(page).catch(() => {});
    }
  }

  async renderPage(p) {
    const scale = this.scale;
    if (p.renderedScale === scale && p.rendered) return;
    p.renderTask?.cancel();
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const viewport = p.pdfPage.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width * dpr);
    canvas.height = Math.floor(viewport.height * dpr);
    canvas.style.width = `${Math.floor(viewport.width)}px`;
    canvas.style.height = `${Math.floor(viewport.height)}px`;
    const ctx = canvas.getContext('2d', { alpha: false });
    const task = p.pdfPage.render({
      canvasContext: ctx,
      viewport,
      transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
    });
    p.renderTask = task;
    try {
      await task.promise;
    } catch (err) {
      if (err?.name === 'RenderingCancelledException') return;
      throw err;
    }
    if (scale !== this.scale) return;
    p.canvasWrap.replaceChildren(canvas);
    p.rendered = true;
    p.renderedScale = scale;

    // Selectable text layer
    p.el.querySelector('.textLayer')?.remove();
    const textDiv = document.createElement('div');
    textDiv.className = 'textLayer';
    p.el.append(textDiv);
    try {
      const layer = new pdfjs.TextLayer({ textContentSource: p.pdfPage.streamTextContent(), container: textDiv, viewport });
      await layer.render();
    } catch {
      textDiv.remove();
    }
  }

  // ---------- zoom ----------

  applyZoom(mode, { keepPosition = true, anchor } = {}) {
    if (!this.doc || (typeof mode === 'string' && !this.container.clientWidth)) {
      this.zoomMode = mode;
      return;
    }
    const pos = keepPosition ? this.getPosition(anchor) : null;
    this.zoomMode = mode;
    const newScale = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, this.computeScale(mode)));
    if (Math.abs(newScale - this.scale) < 0.001) return;
    this.scale = newScale;
    for (const p of this.pages) {
      this.sizePage(p);
      p.rendered = p.renderedScale === this.scale;
      // keep the old (blurry) canvas stretched until the new one is ready
      const c = p.canvasWrap.querySelector('canvas');
      if (c) {
        c.style.width = '100%';
        c.style.height = '100%';
      }
      p.el.querySelector('.textLayer')?.remove();
    }
    if (pos) {
      const top = this.offsetForPosition(pos, this.pages);
      this.container.scrollTop = anchor ? top - pos.anchorOffsetY : top;
      if (anchor) this.container.scrollLeft = pos.fracX * this.pagesEl.scrollWidth - pos.anchorOffsetX;
    }
    const visible = this.pagesInRange(this.pages, this.container.scrollTop - 600, this.container.scrollTop + this.container.clientHeight + 600);
    visible.forEach((p) => this.renderPage(p).catch(() => {}));
    this.emitState();
  }

  zoomTo(scale, anchor) {
    this.applyZoom(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale)), { keepPosition: true, anchor });
  }
  zoomIn() {
    this.zoomTo(this.scale * 1.2);
  }
  zoomOut() {
    this.zoomTo(this.scale / 1.2);
  }

  // ---------- position ----------

  /** Where the reader is: page index + fraction into that page. */
  getPosition(anchor) {
    const c = this.container;
    let refY = c.scrollTop;
    let anchorOffsetY = 0;
    let anchorOffsetX = 0;
    if (anchor) {
      const r = c.getBoundingClientRect();
      anchorOffsetY = anchor.clientY - r.top;
      anchorOffsetX = anchor.clientX - r.left;
      refY += anchorOffsetY;
    }
    let y = 12;
    for (let i = 0; i < this.pages.length; i++) {
      const h = Math.floor(this.pages[i].height * this.scale);
      if (refY < y + h + 12 || i === this.pages.length - 1) {
        return {
          index: i,
          frac: (refY - y) / h,
          left: c.scrollLeft,
          anchorOffsetY,
          anchorOffsetX,
          fracX: this.pagesEl.scrollWidth ? (c.scrollLeft + anchorOffsetX) / this.pagesEl.scrollWidth : 0,
        };
      }
      y += h + 12;
    }
    return { index: 0, frac: 0, left: 0, anchorOffsetY, anchorOffsetX, fracX: 0 };
  }

  offsetForPosition(pos, pages) {
    let y = 12;
    for (let i = 0; i < Math.min(pos.index, pages.length); i++) y += Math.floor(pages[i].height * this.scale) + 12;
    const p = pages[Math.min(pos.index, pages.length - 1)];
    return p ? y + pos.frac * Math.floor(p.height * this.scale) : 0;
  }

  currentPage() {
    if (!this.pages.length) return 0;
    const mid = this.container.scrollTop + this.container.clientHeight / 3;
    let y = 12;
    for (const p of this.pages) {
      y += Math.floor(p.height * this.scale) + 12;
      if (mid < y) return p.number;
    }
    return this.pages.length;
  }

  goToPage(n) {
    const p = this.pages[n - 1];
    if (p) this.container.scrollTop = p.el.offsetTop - 12;
  }

  emitState() {
    this.opts.onState?.({ page: this.currentPage(), pages: this.pageCount, scale: this.scale, mode: this.zoomMode });
  }

  // ---------- SyncTeX ----------

  handleDblClick(e) {
    const pageEl = e.target.closest?.('.pdf-page');
    if (!pageEl || !this.opts.onDoubleClick) return;
    const r = pageEl.getBoundingClientRect();
    const x = (e.clientX - r.left) / this.scale;
    const y = (e.clientY - r.top) / this.scale;
    this.opts.onDoubleClick(Number(pageEl.dataset.page), x, y);
  }

  /** Scroll to and flash SyncTeX boxes (coordinates in PDF points, origin top-left, v = baseline). */
  highlight(boxes) {
    if (!boxes?.length) return;
    const first = boxes[0];
    const page = this.pages[first.page - 1];
    if (!page) return;
    const top = (first.v - first.height) * this.scale;
    const target = page.el.offsetTop + top - this.container.clientHeight / 3;
    this.container.scrollTo({ top: Math.max(0, target), behavior: 'smooth' });
    for (const b of boxes) {
      const p = this.pages[b.page - 1];
      if (!p) continue;
      const mark = document.createElement('div');
      mark.className = 'sync-highlight';
      Object.assign(mark.style, {
        left: `${b.h * this.scale}px`,
        top: `${(b.v - b.height) * this.scale}px`,
        width: `${Math.max(4, b.width) * this.scale}px`,
        height: `${Math.max(6, b.height + 2) * this.scale}px`,
      });
      p.el.append(mark);
      setTimeout(() => mark.remove(), 2200);
    }
  }
}
