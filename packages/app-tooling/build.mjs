// Builds dist/ from src/: tsc compiles every module (TypeScript and the .mjs/.cjs
// still in JavaScript), and marks each program under dist/bin/ executable, as
// its source is, so linking the package changes no file mode. A JavaScript module with a declaration written by hand
// beside it is one tsc leaves out (the declaration stands for it), so the build
// copies both across as they are.
import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, globSync, rmSync } from 'node:fs';
import path from 'node:path';

const here = import.meta.dirname;
rmSync(path.join(here, 'dist'), { recursive: true, force: true });
execFileSync(path.join(here, 'node_modules', '.bin', 'tsc'), ['-p', path.join(here, 'tsconfig.build.json')], { stdio: 'inherit' });
for (const declaration of globSync('src/**/*.d.{mts,cts}', { cwd: here })) {
  const module = declaration.replace(/\.d\.(m|c)ts$/, '.$1js');
  for (const file of [declaration, module]) {
    cpSync(path.join(here, file), path.join(here, 'dist', path.relative('src', file)));
  }
}
for (const program of globSync('dist/bin/*.mjs', { cwd: here })) chmodSync(path.join(here, program), 0o755);
