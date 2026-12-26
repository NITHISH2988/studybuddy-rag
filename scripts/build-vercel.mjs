import { readFile, writeFile } from 'node:fs/promises';

const index = new URL('../src/studybuddy/static/index.html', import.meta.url);
const marker = '<!-- STUDYBUDDY_CONFIG -->';
const html = await readFile(index, 'utf8');
const value = JSON.stringify(process.env.STUDYBUDDY_API_URL || '').replaceAll('<', '\\u003c');
const config = `<script data-studybuddy-config>window.STUDYBUDDY_API_URL = ${value};</script>`;
if (!html.includes(marker)) throw new Error('Missing frontend configuration marker');
const clean = html.replace(/<script data-studybuddy-config>.*?<\/script>\s*/g, '');
await writeFile(index, clean.replace(marker, `${marker}\n${config}`));
