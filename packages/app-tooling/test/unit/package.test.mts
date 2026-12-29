import assert from 'node:assert/strict';
import { existsSync, globSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

/** The package's own directory. */
const ROOT = new URL('../../', import.meta.url);
const read = (file: string) => readFileSync(new URL(file, ROOT), 'utf8');

/** An export of package.json: a file, or one per condition. */
type ExportTarget = string | { types: string; default: string };

/** package.json, as far as these tests read it. */
interface Manifest {
  name: string;
  version: string;
  license: string;
  files: string[];
  exports: Record<string, ExportTarget>;
  bin: Record<string, string>;
  engines: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies: Record<string, string>;
  peerDependencies: Record<string, string>;
  peerDependenciesMeta: Record<string, { optional?: boolean }>;
}

const pkg: Manifest = JSON.parse(read('./package.json'));

/** Every file an export points at, `types` included. */
const targets = Object.values(pkg.exports).flatMap((target) =>
  typeof target === 'string' ? [target] : Object.values(target),
);

test('every export points at a file that exists', () => {
  for (const target of targets) assert.ok(existsSync(new URL(target, ROOT)), target);
});

test('every exported file is in the published file list', () => {
  const published = (target: string) =>
    target === './package.json' ||
    pkg.files.some((entry) => target === `./${entry}` || target.startsWith(`./${entry}/`));
  for (const target of targets) assert.ok(published(target), target);
});

// A program reads its data from the package directory, two levels above its own
// (`new URL('../../contract.json', import.meta.url)`, the same from src/bin/ as
// from the dist/bin/ it is built to); a file npm does not pack is a crash in
// every app, and nothing run from this checkout would notice.
test('every file a program or module reads from the package directory is published', () => {
  const sources = ['src/bin', 'src/lib'].flatMap((dir) =>
    readdirSync(new URL(`../../${dir}/`, import.meta.url))
      .filter((name) => /\.m?ts$|\.mjs$/.test(name) && !name.endsWith('.d.mts'))
      .map((name) => `${dir}/${name}`),
  );
  const reads = new Set<string>();
  for (const source of sources) {
    const text = read(`./${source}`);
    for (const m of text.matchAll(/new URL\(['`]\.\.\/\.\.\/([^'`]+)['`]/g)) reads.add(m[1] as string);
    for (const m of text.matchAll(/'\.\.', '\.\.', '([^']+)'/g)) reads.add(m[1] as string);
  }
  assert.ok(reads.has('sync/dev-dependencies/package.json') && reads.has('contract.json'), [...reads].join(', '));
  for (const file of reads) {
    assert.ok(
      // A directory counts when what it holds is published: fastlane/ is read for
      // its Fastfile and lanes/, which are.
      pkg.files.some((entry) => file === entry || file.startsWith(`${entry}/`) || entry.startsWith(`${file}/`)),
      `${file} is read at run time and not in the published file list`,
    );
  }
});

// The tests run src/, and an app runs dist/: a relative import the build left
// naming a file dist/ does not have (a module since moved to TypeScript, imported
// by its .mts name from a JavaScript module copied as it was) loads in every
// test here and fails in every app.
test('every relative import in dist/ names a file dist/ has', () => {
  const modules = globSync('dist/**/*.{mjs,cjs}', { cwd: fileURLToPath(ROOT) });
  assert.ok(modules.length > 80, `only ${modules.length} modules under dist/`);
  for (const module of modules) {
    const text = read(`./${module}`);
    const imports = [...text.matchAll(/(?:from\s+|import\(\s*|require\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g)].map(
      ([, specifier]) => specifier as string,
    );
    for (const specifier of imports) {
      const target = path.join(path.dirname(module), specifier);
      assert.ok(
        existsSync(new URL(`../../${target}`, import.meta.url)),
        `${module} imports ${specifier}, and dist/ has no ${target}`,
      );
    }
  }
});

// npm packs a LICENSE only from the package directory, never through a symlink,
// and a CHANGELOG.md only when `files` names it; release-please writes this
// component's changelog here, so a consumer reading the installed package finds it.
test("the package ships its README, CHANGELOG and LICENSE, the LICENSE the repository's own", () => {
  for (const file of ['README.md', 'CHANGELOG.md', 'LICENSE']) {
    assert.ok(pkg.files.includes(file), `${file} is not in the published file list`);
    assert.ok(existsSync(new URL(`../../${file}`, import.meta.url)), `${file} is missing`);
  }
  assert.equal(read('./LICENSE'), read('../../LICENSE'), "the package LICENSE is not the repository's");
  assert.match(
    read('./LICENSE'),
    new RegExp(`^${pkg.license} License\n`),
    `the LICENSE is not the ${pkg.license} license package.json names`,
  );
});

// The presets: presets/ holds the ones both stacks extend, expo/ the ones only
// an Expo app does. expo/ also keeps the paths 0.12 published presets/ under,
// as aliases of the same files. The code is built from src/<directory>/ to
// dist/<directory>/; the configuration files (lefthook, Biome, TypeScript) stay
// in the package's own presets/ and expo/.
const PRESET_DIRECTORIES = ['./expo/', './presets/'];
const isPreset = (file: string) =>
  PRESET_DIRECTORIES.some((directory) => file.replace(/^\.\/dist\//, './').startsWith(directory));

test('each preset module carries its type declarations', () => {
  for (const directory of PRESET_DIRECTORIES) {
    const presets = readdirSync(new URL(`../../src/${directory.slice(2)}`, import.meta.url)).filter(
      (name) => /\.m?ts$|\.mjs$/.test(name) && !name.endsWith('.d.mts'),
    );
    assert.ok(presets.length > 0, `no preset modules under src/${directory.slice(2)}`);
    for (const file of presets) {
      const declaration = `./dist/${directory.slice(2)}${file.replace(/\.m?[jt]s$/, '.d.mts')}`;
      assert.ok(targets.includes(declaration), `${declaration} is not exported: ${file} has no declarations`);
    }
  }
});

test('every preset is exported under expo/ or presets/, and nothing else is', () => {
  for (const [name, target] of Object.entries(pkg.exports)) {
    const files = typeof target === 'string' ? [target] : Object.values(target);
    for (const file of files) assert.equal(isPreset(file), isPreset(name), `${name} -> ${file}`);
  }
});

test('the expo/ lefthook path 0.12 published is a copy of presets/lefthook.yml', () => {
  // lefthook reads extends: as a file path, not through the export map, so the
  // alias is a file of its own and has to stay the same bytes.
  assert.equal(read('./expo/lefthook.yml'), read('./presets/lefthook.yml'));
});

// The presets are CommonJS-loadable ES modules: an app's metro.config.js and
// fingerprint.config.js `require()` them, which node does without a flag from
// 22.12. One package, one floor, so the programs share it.
/**
 * The public modules as the README declares them, under "What an app imports":
 * each row's import and the names it exports, a link's text left out.
 */
function declaredModules() {
  const readme = read('./README.md');
  const start = readme.indexOf('\n## What an app imports\n');
  assert.notEqual(start, -1, 'the README has a "What an app imports" section');
  const section = readme.slice(start, readme.indexOf('\n## ', start + 1));
  const rows = [...section.matchAll(/^\| `@blinkbitcoin\/app-tooling\/([^`]+)` \| (.*) \|$/gm)];
  assert.ok(rows.length > 0, 'the section has no table of imports');
  return new Map(
    rows.map(([, subpath, cell]) => {
      const names = [...(cell as string).replace(/\[[^\]]*\]\([^)]*\)/g, '').matchAll(/`([A-Za-z_$][\w$]*)`/g)].map(
        ([, name]) => name as string,
      );
      return [`./${subpath}`, names.toSorted()];
    }),
  );
}

/** The code each export resolves to at run time, for the modules outside the presets. */
const modules = Object.entries(pkg.exports)
  .filter(([name]) => !isPreset(name) && !name.endsWith('.json'))
  .map(([name, target]): [string, string] => [name, typeof target === 'string' ? target : target.default]);

test('every program in the bin map is executable, so linking the package changes no file mode', () => {
  for (const file of Object.values(pkg.bin)) {
    const mode = statSync(new URL(file, ROOT)).mode;
    assert.ok((mode & 0o111) !== 0, `${file} is not executable: chmod +x it and commit the mode`);
  }
});

test('no program is an import: each one is run, from the bin map', () => {
  for (const [name, file] of modules) assert.ok(!file.startsWith('./dist/bin/'), `${name} -> ${file}`);
  for (const file of Object.values(pkg.bin)) assert.ok(file.startsWith('./dist/bin/'), file);
});

test('the modules an app imports are the ones the README declares, each exporting exactly its declared names', async () => {
  const declared = declaredModules();
  assert.deepEqual(modules.map(([name]) => name).toSorted(), [...declared.keys()].toSorted());
  for (const [name, file] of modules) {
    const actual = Object.keys(await import(new URL(file, ROOT).href)).toSorted();
    assert.deepEqual(
      actual,
      declared.get(name),
      `${name} (${file}) exports what the README does not declare, or lacks what it does`,
    );
  }
});

test('a typed module declares the same names it exports', async () => {
  for (const [name, target] of Object.entries(pkg.exports)) {
    if (typeof target === 'string' || isPreset(name)) continue;
    const declarations = read(target.types);
    const typed = [...declarations.matchAll(/^export (?:declare )?(?:class|const|function) (\w+)/gm)]
      .map(([, word]) => word)
      .toSorted();
    const actual = Object.keys(await import(new URL(target.default, ROOT).href)).toSorted();
    assert.deepEqual(typed, actual, name);
  }
});

test('the engines floor is the one the presets need', () => {
  assert.deepEqual(pkg.engines, { node: '>=22.12' });
});

test('it bundles nothing: every tool a preset names is an optional peer dependency', () => {
  assert.equal(pkg.dependencies, undefined);
  assert.deepEqual(Object.keys(pkg.peerDependenciesMeta).toSorted(), Object.keys(pkg.peerDependencies).toSorted());
  for (const [name, meta] of Object.entries(pkg.peerDependenciesMeta)) assert.deepEqual(meta, { optional: true }, name);
});

// The presets, the starters and the declarations are tested under this package's own Biome,
// oxlint and TypeScript, so those are the versions apps install.
test('its development tools are the versions sync-tooling writes into an app', () => {
  const apps: Record<string, string> = JSON.parse(read('./sync/dev-dependencies/package.json')).devDependencies;
  const own = pkg.devDependencies;
  const fix = 'package.json and sync/dev-dependencies/package.json move together: set both to the same version';
  for (const tool of ['@biomejs/biome', 'oxlint']) assert.equal(own[tool], apps[tool], `${tool}: ${fix}`);
  assert.equal(`npm:typescript@${own.typescript}`, apps['@typescript/native'], `@typescript/native: ${fix}`);
});

test('release-please releases it as a package component, from the version in its package.json', () => {
  const config = JSON.parse(read('../../release-please-config.json'));
  const manifest = JSON.parse(read('../../.release-please-manifest.json'));
  assert.equal(pkg.name, '@blinkbitcoin/app-tooling');
  assert.deepEqual(Object.keys(config.packages), [
    '.',
    'packages/app-tooling',
    'packages/story-contract',
    'packages/shard-runner',
  ]);
  assert.deepEqual(Object.keys(manifest), [
    '.',
    'packages/app-tooling',
    'packages/story-contract',
    'packages/shard-runner',
  ]);
  assert.equal(manifest['packages/app-tooling'], pkg.version);
  const entry = config.packages['packages/app-tooling'];
  assert.equal(entry['release-type'], 'node');
  assert.equal(entry['package-name'], pkg.name);
  assert.equal(entry.component, 'app-tooling');
});

// The consumer guide shows what each of the template's configuration files
// becomes. Those are the files the preset tests evaluate, so the guide must
// show them byte for byte: an example that drifted from the tested file would
// be a promise nothing checks.
test("the consumer guide shows each of the template's future configuration files exactly", () => {
  const guide = read('../../docs/consumer-guide.md');
  const start = guide.indexOf('\n## Expo presets\n');
  assert.notEqual(start, -1, 'the guide has an "Expo presets" section');
  const end = guide.indexOf('\n## ', start + 1);
  const section = guide.slice(start, end === -1 ? undefined : end);
  const blocks = [...section.matchAll(/^```[a-z]*\n([\s\S]*?)^```$/gm)].map(([, body]) => body);
  const dir = new URL('../fixtures/template/', import.meta.url);
  for (const tool of readdirSync(dir)) {
    const future = readdirSync(new URL(`${tool}/`, dir)).find((name) => name.startsWith('future.'));
    const text = readFileSync(new URL(`${tool}/${future}`, dir), 'utf8');
    assert.ok(blocks.includes(text), `the guide does not show fixtures/template/${tool}/${future} as it is`);
  }
});
