import { api } from './api.js';
import { h, icon, button, iconButton, toast, dialog, prompt, confirm, menu, timeAgo, prefs, applyTheme } from './ui.js';

export async function renderDashboard(root, session) {
  document.title = 'Projects · Cuartilla';
  let projects = [];
  let filter = '';

  const list = h('div', { class: 'project-list' });
  const search = h('input', {
    type: 'search',
    class: 'input search',
    placeholder: 'Search projects',
    'aria-label': 'Search projects',
    oninput: (e) => {
      filter = e.target.value.toLowerCase();
      draw();
    },
  });

  const fileInput = h('input', {
    type: 'file',
    accept: '.zip,application/zip',
    hidden: true,
    onchange: async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (file) await importZip(file);
    },
  });

  async function importZip(file) {
    toast(`Importing ${file.name}…`);
    try {
      const p = await api.importProject(file);
      location.hash = `#/p/${p.id}`;
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function load() {
    try {
      projects = await api.listProjects();
    } catch (err) {
      toast(err.message, 'error');
    }
    draw();
  }

  function draw() {
    const shown = projects.filter((p) => p.name.toLowerCase().includes(filter));
    if (!projects.length) {
      list.replaceChildren(
        h(
          'div',
          { class: 'empty' },
          h('div', { class: 'empty-mark' }, icon('file', 40)),
          h('h2', {}, 'No projects yet'),
          h('p', {}, 'Start from a template or upload a .zip of an existing LaTeX project.'),
          h('div', { class: 'row' }, button('New project', { icon: 'plus', variant: 'primary', onClick: newProject }), button('Upload .zip', { icon: 'upload', onClick: () => fileInput.click() })),
        ),
      );
      return;
    }
    if (!shown.length) {
      list.replaceChildren(h('p', { class: 'muted pad' }, `No projects match “${filter}”.`));
      return;
    }
    list.replaceChildren(
      h(
        'table',
        { class: 'projects' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Name'), h('th', { class: 'col-engine' }, 'Compiler'), h('th', { class: 'col-date' }, 'Last modified'), h('th', { class: 'col-actions' }, h('span', { class: 'sr-only' }, 'Actions')))),
        h(
          'tbody',
          {},
          shown.map((p) =>
            h(
              'tr',
              {},
              h('td', {}, h('a', { href: `#/p/${p.id}`, class: 'project-link' }, icon('file'), h('span', {}, p.name))),
              h('td', { class: 'col-engine muted' }, p.engine),
              h('td', { class: 'col-date muted', title: new Date(p.updated).toLocaleString() }, timeAgo(p.updated)),
              h(
                'td',
                { class: 'col-actions' },
                iconButton('copy', 'Duplicate', () => duplicate(p)),
                h('a', { class: 'icon-btn', href: api.zipUrl(p.id), title: 'Download source', 'aria-label': 'Download source' }, icon('download')),
                iconButton('more', 'More actions', (e) => {
                  e.currentTarget.dataset.align = 'right';
                  menu(
                    [
                      { label: 'Rename', icon: 'edit', onClick: () => rename(p) },
                      { label: 'Duplicate', icon: 'copy', onClick: () => duplicate(p) },
                      { label: 'Download source (.zip)', icon: 'download', onClick: () => (location.href = api.zipUrl(p.id)) },
                      'separator',
                      { label: 'Delete', icon: 'trash', danger: true, onClick: () => remove(p) },
                    ],
                    e.currentTarget,
                  );
                }),
              ),
            ),
          ),
        ),
      ),
    );
  }

  async function rename(p) {
    const name = await prompt('Rename project', { value: p.name, okLabel: 'Rename' });
    if (!name || name === p.name) return;
    try {
      await api.updateProject(p.id, { name });
      await load();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function duplicate(p) {
    const name = await prompt('Duplicate project', { value: `${p.name} (copy)`, okLabel: 'Duplicate' });
    if (!name) return;
    try {
      await api.duplicateProject(p.id, name);
      await load();
      toast('Project duplicated', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function remove(p) {
    if (!(await confirm('Delete project?', `“${p.name}” and all its files will be permanently deleted.`, { okLabel: 'Delete', danger: true }))) return;
    try {
      await api.deleteProject(p.id);
      await load();
      toast('Project deleted');
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function newProject() {
    let templates = [];
    try {
      templates = await api.templates();
    } catch (err) {
      return toast(err.message, 'error');
    }
    let chosen = templates.find((t) => t.id === 'article')?.id || templates[0]?.id;
    const nameInput = h('input', { class: 'input', type: 'text', value: 'Untitled project', required: true, 'aria-label': 'Project name' });
    const grid = h(
      'div',
      { class: 'template-grid', role: 'radiogroup', 'aria-label': 'Template' },
      templates.map((t) =>
        h(
          'label',
          { class: 'template' },
          h('input', {
            type: 'radio',
            name: 'tpl',
            value: t.id,
            checked: t.id === chosen,
            onchange: () => (chosen = t.id),
          }),
          h('span', { class: 'template-card' }, h('strong', {}, t.label), h('small', {}, t.description)),
        ),
      ),
    );
    dialog({
      title: 'New project',
      wide: true,
      body: h('div', {}, h('label', { class: 'field' }, h('span', {}, 'Name'), nameInput), h('div', { class: 'field' }, h('span', {}, 'Template'), grid)),
      actions: [
        { label: 'Cancel', value: null },
        {
          label: 'Create',
          variant: 'primary',
          submit: true,
          onClick: async (close) => {
            const name = nameInput.value.trim();
            if (!name) return nameInput.focus();
            try {
              const p = await api.createProject(name, chosen);
              close(true);
              location.hash = `#/p/${p.id}`;
            } catch (err) {
              toast(err.message, 'error');
            }
          },
        },
      ],
    });
    setTimeout(() => nameInput.select());
  }

  const themeBtn = iconButton(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon', 'Toggle dark mode', () => {
    prefs.set('theme', document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
    applyTheme();
    themeBtn.replaceChildren(icon(document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon'));
  });

  // Drop a .zip anywhere on the page to import it.
  const onDrop = (e) => {
    const file = [...(e.dataTransfer?.files || [])].find((f) => f.name.toLowerCase().endsWith('.zip'));
    if (!file) return;
    e.preventDefault();
    importZip(file);
  };
  const onDragOver = (e) => {
    if ([...(e.dataTransfer?.items || [])].some((i) => i.kind === 'file')) e.preventDefault();
  };
  document.addEventListener('drop', onDrop);
  document.addEventListener('dragover', onDragOver);

  root.append(
    h(
      'div',
      { class: 'dashboard' },
      h(
        'header',
        { class: 'topbar' },
        h('a', { class: 'brand', href: '#/' }, h('img', { src: '/favicon.svg', alt: '', width: 22, height: 22 }), h('span', {}, 'Cuartilla')),
        h('div', { class: 'spacer' }),
        themeBtn,
        session.authEnabled
          ? iconButton('logout', 'Sign out', async () => {
              await api.logout();
              location.href = '/login.html';
            })
          : null,
      ),
      h(
        'main',
        { class: 'dash-main' },
        h(
          'div',
          { class: 'dash-head' },
          h('h1', {}, 'Projects'),
          h('div', { class: 'row' }, search, button('Upload .zip', { icon: 'upload', onClick: () => fileInput.click() }), button('New project', { icon: 'plus', variant: 'primary', onClick: newProject })),
        ),
        list,
        fileInput,
      ),
    ),
  );

  await load();
  return {
    destroy() {
      document.removeEventListener('drop', onDrop);
      document.removeEventListener('dragover', onDragOver);
    },
  };
}
