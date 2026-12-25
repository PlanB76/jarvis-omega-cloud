/**
 * Copies public/ into docs/ (for GitHub Pages mirror without GitHub Actions).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const pubDir = path.join(root, 'public');
const docsDir = path.join(root, 'docs');

fs.mkdirSync(docsDir, { recursive: true });
const files = fs.readdirSync(pubDir).sort();
let count = 0;
for (const file of files) {
  const srcPath = path.join(pubDir, file);
  if (!fs.statSync(srcPath).isFile()) continue;
  fs.copyFileSync(srcPath, path.join(docsDir, file));
  count++;
}
console.log(JSON.stringify({ ok: true, filesCopiedToDocs: count }));
