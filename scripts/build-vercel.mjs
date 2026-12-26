import { build } from 'esbuild';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';

await mkdir('dist/assets', { recursive: true });
for (const file of ['app.css', 'app.js']) {
  await cp('src/studybuddy/static/' + file, 'dist/assets/' + file);
}
const html = await readFile('src/studybuddy/static/index.html', 'utf8');
await writeFile('dist/index.html', html.replace(
  '<script src="/assets/app.js" defer>',
  '<script src="/assets/local-runtime.js" defer></script><script src="/assets/app.js" defer>'
));
await build({
  entryPoints: ['scripts/browser-runtime.js'],
  outfile: 'dist/assets/local-runtime.js',
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  minify: true,
});
await cp('node_modules/pdfjs-dist/build/pdf.worker.min.mjs', 'dist/assets/pdf.worker.min.mjs');
