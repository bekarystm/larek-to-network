// Сборка: сервер и страница компилируются tsc, статика и шрифт копируются рядом.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const at = (...parts) => path.join(root, ...parts);
const require = createRequire(import.meta.url);
const tsc = path.join(path.dirname(require.resolve('typescript/package.json')), 'bin', 'tsc');

rmSync(at('dist'), { recursive: true, force: true });
for (const project of ['tsconfig.json', 'web/tsconfig.json']) {
  execFileSync(process.execPath, [tsc, '-p', at(project)], { stdio: 'inherit', cwd: root });
}

mkdirSync(at('dist/public/fonts'), { recursive: true });
cpSync(at('web/index.html'), at('dist/public/index.html'));
cpSync(at('web/styles.css'), at('dist/public/styles.css'));
const fonts = path.join(at('node_modules'), '@fontsource/golos-text/files');
for (const subset of ['cyrillic', 'latin']) {
  for (const weight of [400, 600, 800]) {
    const file = `golos-text-${subset}-${weight}-normal.woff2`;
    cpSync(path.join(fonts, file), at('dist/public/fonts', file));
  }
}
