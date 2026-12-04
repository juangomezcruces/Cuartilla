// Bundles the browser code in client/ into public/build/.
import * as esbuild from 'esbuild';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'public', 'build');
const watch = process.argv.includes('--watch');

await fs.mkdir(out, { recursive: true });
await fs.copyFile(
  path.join(root, 'node_modules', 'pdfjs-dist', 'build', 'pdf.worker.min.mjs'),
  path.join(out, 'pdf.worker.min.mjs'),
);

const options = {
  entryPoints: [path.join(root, 'client', 'main.js')],
  bundle: true,
  format: 'esm',
  target: ['es2022'],
  outfile: path.join(out, 'app.js'),
  minify: !watch,
  sourcemap: true,
  legalComments: 'linked',
  logLevel: 'info',
};

if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
  console.log('Watching client/ for changes...');
} else {
  await esbuild.build(options);
}
