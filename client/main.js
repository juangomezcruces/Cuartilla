import { applyTheme } from './ui.js';
import { api } from './api.js';
import { renderDashboard } from './dashboard.js';
import { openEditor } from './editor/editor.js';

applyTheme();

const app = document.getElementById('app');
let current = null; // { destroy() }
let session = { authEnabled: false };

async function route() {
  const hash = location.hash || '#/';
  const m = /^#\/p\/([a-f0-9]{16})/.exec(hash);
  if (current?.canLeave && !(await current.canLeave())) return;
  current?.destroy?.();
  current = null;
  app.replaceChildren();
  if (m) {
    current = await openEditor(app, m[1], session);
  } else {
    current = await renderDashboard(app, session);
  }
}

window.addEventListener('hashchange', route);

(async () => {
  try {
    session = await api.session();
  } catch {}
  route();
})();
