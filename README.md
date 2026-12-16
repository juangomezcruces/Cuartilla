# Cuartilla

*Cuartilla* is Spanish for a sheet of writing paper.

**A free, self-hosted LaTeX editor with live PDF preview.** Write in your browser, compile with a real TeX Live, see errors next to your source, and jump between the code and the PDF. You run it on your own laptop, home server or VPS with one Docker command.

![Cuartilla editor: file tree, LaTeX source and compiled PDF side by side](docs/screenshot.png)

## Features

- **Projects dashboard**: create projects from templates (article, thesis/report, Beamer slides, letter, blank), import a `.zip`, duplicate, rename, download.
- **Editor**: CodeMirror 6 with LaTeX syntax highlighting, bracket matching, code folding, search and replace, multiple cursors, optional Vim key bindings, word wrap, browser spell check, light and dark themes.
- **Context-aware autocomplete**: commands and environments (with snippets), `\ref{}` from every `\label` in the project, `\cite{}` from your `.bib` files, file names for `\input`, `\include`, `\includegraphics` and `\bibliography`, and `\newcommand`s you define.
- **Real compilation** with `latexmk` and your choice of **pdfLaTeX, XeLaTeX or LuaLaTeX**. BibTeX and Biber run automatically. Auxiliary files are cached, so later compiles are fast.
- **Readable logs**: errors, warnings and over/underfull boxes are parsed into a clickable list. Click an entry to jump to the file and line. Errors are also underlined in the editor and marked in the file tree, and the raw log is one click away.
- **SyncTeX in both directions**: double-click the PDF to jump to the source line, or press **Ctrl/Cmd+Alt+J** ("Go to PDF") to highlight the cursor's position in the PDF.
- **PDF viewer** (pdf.js): continuous scrolling, zoom (including Ctrl+wheel), fit width or page, selectable text, and it keeps your place between compiles.
- **Files**: multi-file projects with folders, drag-and-drop upload, drag to move, rename, delete, image preview, choose the main document, document outline.
- **Autosave**, plus optional auto-compile on save.
- **Optional password protection**, compile time limits, and sandboxing that stops documents from reading files outside their project.
- Works on phones too (files, editor and PDF become tabs).

<img src="docs/mobile.png" alt="Cuartilla on a phone: dashboard, editor and PDF" width="600" />

## Quick start (Docker)

You need [Docker](https://docs.docker.com/get-docker/).

```bash
git clone https://github.com/juangomezcruces/Cuartilla.git cuartilla
cd cuartilla
docker compose up -d --build
```

Open <http://localhost:3000>. The first build downloads the current TeX Live release from CTAN (about 2 GB), so it takes a few minutes. Your projects are stored in the `cuartilla-data` Docker volume.

To require a password, put it in a `.env` file next to `docker-compose.yml` and restart:

```bash
echo "APP_PASSWORD=choose-something-long" > .env
docker compose up -d
```

### Want every LaTeX package?

The default image includes the common TeX Live collections (LaTeX extra, science, pictures/TikZ, publishers' classes, BibLaTeX/Biber, XeTeX, LuaTeX, English/German/European languages). If a document needs something missing, build with the full distribution (about 5 GB):

```bash
docker compose build --build-arg TEXLIVE=full && docker compose up -d
```

## Running without Docker

Requirements: Node.js 20 or newer, and a TeX distribution that provides `latexmk` and `synctex`:

- **macOS**: [MacTeX](https://tug.org/mactex/) (or `brew install --cask mactex-no-gui`).
- **Windows**: [MiKTeX](https://miktex.org/) or [TeX Live](https://tug.org/texlive/). MiKTeX's `latexmk` also needs Perl ([Strawberry Perl](https://strawberryperl.com/)); TeX Live includes it.
- **Linux**: `sudo apt install texlive-full latexmk` (or a smaller set of `texlive-*` packages).

Cuartilla looks for LaTeX on your `PATH` and in the usual install folders (`/Library/TeX/texbin`, `/usr/local/texlive/<year>/bin/…`, `C:\texlive\<year>\bin\windows`, MiKTeX's folder). The startup log says which `latexmk` it found. If yours is somewhere else, set `TEX_BIN` to that folder.

```bash
npm install
npm run build     # bundles the browser code into public/build
npm start         # http://localhost:3000
```

For development, `npm run dev` rebuilds the browser code and restarts the server when files change. Run the tests with `npm test`.

## Configuration

All settings are environment variables.

| Variable             | Default  | Meaning                                                                                                        |
| -------------------- | -------- | -------------------------------------------------------------------------------------------------------------- |
| `PORT`               | `3000`   | Port to listen on.                                                                                             |
| `HOST`               | `0.0.0.0`| Interface to bind to. Use `127.0.0.1` to allow only local access.                                              |
| `DATA_DIR`           | `./data` | Where projects, compile caches and PDFs are stored (`/data` in Docker).                                        |
| `APP_PASSWORD`       | *(none)* | When set, the app asks for this password. **Set it if anyone else can reach the server.**                      |
| `SESSION_SECRET`     | derived  | Secret for signing the login cookie. Changing it signs everyone out.                                           |
| `COMPILE_TIMEOUT`    | `120`    | Seconds before a compile is stopped.                                                                           |
| `MAX_UPLOAD_MB`      | `50`     | Largest file that can be uploaded.                                                                             |
| `ALLOW_SHELL_ESCAPE` | `false`  | Enables `\write18` (needed by `minted`, some `tikz` externalisation) and project `.latexmkrc` files. **Only for trusted users**: it lets documents run commands on the server. |
| `TEX_BIN`            | *(auto)* | Folder containing `latexmk`, if Cuartilla can't find your TeX installation by itself (not needed with Docker). |
| `TRUST_PROXY`        | `false`  | Set to `true` behind a reverse proxy (nginx, Caddy, Traefik) so HTTPS and client IPs are detected correctly.   |

### Putting it on the internet

Run it behind a reverse proxy that provides HTTPS, set `APP_PASSWORD` and `TRUST_PROXY=true`. With [Caddy](https://caddyserver.com/) the whole proxy config is:

```
latex.example.com {
    reverse_proxy localhost:3000
}
```

## Keyboard shortcuts

| Shortcut                      | Action                          |
| ----------------------------- | ------------------------------- |
| Ctrl/Cmd + Enter, Ctrl/Cmd + S | Save and recompile             |
| Ctrl/Cmd + Alt + J            | Show cursor position in the PDF |
| Double-click the PDF          | Jump to the source line         |
| Ctrl/Cmd + F                  | Find and replace                |
| Ctrl/Cmd + /                  | Toggle comment                  |
| Ctrl/Cmd + B / I              | Bold / italic                   |
| Ctrl + Space                  | Autocomplete                    |
| Ctrl/Cmd + mouse wheel        | Zoom the PDF                    |

## How it works

```
browser                                   server (Node.js + Express)
───────                                   ──────────────────────────
CodeMirror 6 editor ── autosave ────────► data/projects/<id>/files/…
pdf.js viewer       ◄── output.pdf ─────── data/output/<id>/
log panel           ◄── parsed log ─────── latexmk in data/compiles/<id>/
SyncTeX clicks      ◄─► synctex view/edit
```

- `server/`: the Express app. `projects.js` stores files, `compiler.js` mirrors a project into its compile directory and runs `latexmk`, `logParser.js` turns TeX logs into structured errors, `auth.js` is the optional password gate.
- `client/`: plain JavaScript modules (no framework) bundled with esbuild. `editor/` holds the editor, PDF viewer, file tree and log panel.
- Projects are plain folders on disk, so you can back them up, or put `data/projects` under git, with ordinary tools.

### Security model

Cuartilla is built for one person or a small group of trusted people. Out of the box:

- `\write18` (shell escape) is off, and project `.latexmkrc` files are ignored (`-norc`), because both can run arbitrary commands.
- TeX runs with `openin_any=p` and `openout_any=p`, so documents cannot read or write files outside their own project (for example `\input{/etc/passwd}` fails).
- Compiles are time-limited and killed with their whole process group.
- Uploaded files are served with a sandboxing Content-Security-Policy, so an uploaded SVG or HTML file cannot run scripts in the app.
- Zip imports are checked for path traversal and size.

There are no separate user accounts: everyone with the password sees every project. If you need to host untrusted strangers, put each user in their own container.

## Roadmap ideas

Real-time collaborative editing (Yjs), per-user accounts, version history, comments and track changes, Git sync, a rich-text mode, and a word count. Pull requests are welcome.

## About the name

Cuartilla is an independent open-source project. It is not affiliated with or endorsed by Overleaf. If you specifically want Overleaf's own open-source edition, see [overleaf/overleaf](https://github.com/overleaf/overleaf). Cuartilla aims to be much smaller and simpler to run.

## License

[MIT](LICENSE). Bundled libraries keep their own licenses: CodeMirror (MIT), pdf.js (Apache-2.0), Express (MIT). TeX Live, installed in the Docker image, is made of free software under various licenses.
