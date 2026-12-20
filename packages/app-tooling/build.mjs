// Builds dist/ from src/, at the same depth, so a file the package reads from
// its own root (`new URL('../../versions.json', import.meta.url)`) is found from
// both.
//
//   node build.mjs PACKAGE_DIR
//
// tsc compiles every module, the TypeScript and the .mjs/.cjs still in
// JavaScript, and rewrites each relative import of a TypeScript file to the
// JavaScript it becomes (./platforms.mts -> ./platforms.mjs). A JavaScript
// module with a declaration written by hand beside it is one tsc leaves out
// (the declaration stands for it), so the build copies the two across itself,
// rewriting the module's imports the same way: copied as it is, an import of
// a module since moved to TypeScript would name a file dist/ does not have.
// Each program under dist/bin/ is then marked executable, as its source is, so
// linking the package changes no file mode. The package's `build` script names
// itself, `node build.mjs .`.
import { execFileSync } from 'node:child_process';
import { chmodSync, cpSync, globSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** The text with each relative import of a TypeScript file naming the JavaScript it is built to. */
export function rewriteImports(text) {
  return text.replace(/(['"])(\.{1,2}\/[^'"\n]+)\.([mc]?)ts\1/g, '$1$2.$3js$1');
}

/**
 * Builds PACKAGE_DIR's dist/ from its src/ with the TypeScript compiler `tsc`
 * (the package's own by default), run through `run` (execFileSync's shape).
 */
export function build(root, { tsc = path.join(root, 'node_modules', '.bin', 'tsc'), run = execFileSync } = {}) {
  const dist = path.join(root, 'dist');
  rmSync(dist, { recursive: true, force: true });
  run(tsc, ['-p', path.join(root, 'tsconfig.build.json')], { stdio: 'inherit' });
  for (const declaration of globSync('src/**/*.d.{mts,cts}', { cwd: root })) {
    const module = declaration.replace(/\.d\.(m|c)ts$/, '.$1js');
    const target = (file) => path.join(dist, path.relative('src', file));
    mkdirSync(path.dirname(target(declaration)), { recursive: true });
    cpSync(path.join(root, declaration), target(declaration));
    writeFileSync(target(module), rewriteImports(readFileSync(path.join(root, module), 'utf8')));
  }
  for (const program of globSync('dist/bin/*.mjs', { cwd: root })) chmodSync(path.join(root, program), 0o755);
}

if (import.meta.main) build(path.resolve(process.argv[2]));
