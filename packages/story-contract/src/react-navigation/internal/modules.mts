// The app's modules as a graph: what a module imports (named imports followed through
// barrels to the module that defines them), and the module a screen's component comes from.
// Only app/ is read: packages, generated code and tests are not where a screen's controls are.
import path from 'node:path/posix';
import { nodesOfType, parseModule, type t } from './ast.mts';

/** The text of a repository file by its path from the root, or null when there is none. */
export type SourceReader = (file: string) => string | null;

const EXTENSIONS = ['', '.tsx', '.ts', '/index.tsx', '/index.ts'];
const READ = /^app\/.*\.tsx?$/;
const SKIPPED = /\.(?:spec|test)\.tsx?$|^app\/(?:graphql\/generated|i18n\/)/;
const DEPTH = 8;

export type Modules = {
  /** The module as a tree, or null when it is not one that is read. */
  treeOf(file: string): t.File | null;
  /** The module a specifier names from a module, or null for a package or what is not read. */
  resolve(from: string, specifier: string): string | null;
  /** The modules a module (one that is read) imports, its type-only imports aside, in order. */
  importsOf(file: string): readonly string[];
  /** The module a component a module (one that is read) names comes from, wrappers followed. */
  componentOf(file: string, name: string, depth?: number): string | null;
};

const isRead = (file: string): boolean => READ.test(file) && !SKIPPED.test(file);

const exportedName = (node: t.Identifier | t.StringLiteral): string =>
  node.type === 'Identifier' ? node.name : node.value;

/** Whether the module itself declares the export (not a re-export). */
const declares = (file: t.File, name: string): boolean =>
  file.program.body.some((statement) => {
    if (statement.type === 'ExportDefaultDeclaration') return name === 'default';
    if (statement.type !== 'ExportNamedDeclaration' || statement.source) return false;
    const declared = nodesOfType(statement, 'Identifier').map((node) => node.name);
    return declared.includes(name);
  });

/** The source module and local name of a re-export of the name, each kind that could hold it. */
const reexports = (file: t.File, name: string): [string, string][] =>
  file.program.body.flatMap((statement): [string, string][] => {
    if (statement.type === 'ExportAllDeclaration') return [[statement.source.value, name]];
    if (statement.type !== 'ExportNamedDeclaration' || !statement.source) return [];
    const { value } = statement.source;
    return statement.specifiers.flatMap((specifier): [string, string][] =>
      specifier.type === 'ExportSpecifier' && exportedName(specifier.exported) === name
        ? [[value, specifier.local.name]]
        : [],
    );
  });

const importedName = (specifier: t.ImportDeclaration['specifiers'][number]): string | null => {
  if (specifier.type !== 'ImportSpecifier') return null;
  return specifier.importKind === 'type' ? '' : exportedName(specifier.imported);
};

const parseIfRead = (read: SourceReader, file: string): t.File | null => {
  const text = isRead(file) ? read(file) : null;
  return text === null ? null : parseModule(text);
};

const importedBindings = (tree: t.File, name: string) =>
  nodesOfType(tree, 'ImportDeclaration').flatMap((declaration) =>
    declaration.specifiers
      .filter((specifier) => specifier.local.name === name)
      .map(
        (specifier) => [declaration.source.value, importedName(specifier) ?? 'default'] as const,
      ),
  );

const localDeclarator = (tree: t.File, name: string): t.VariableDeclarator | undefined =>
  nodesOfType(tree, 'VariableDeclarator').find(
    (declarator) => declarator.id.type === 'Identifier' && declarator.id.name === name,
  );

type GraphState = {
  readonly parsedOf: (file: string) => t.File | null;
  readonly resolve: (from: string, specifier: string) => string | null;
};

const makeGraphState = (read: SourceReader): GraphState => {
  const parsed = new Map<string, t.File | null>();
  const parsedOf = (file: string): t.File | null => {
    if (!parsed.has(file)) parsed.set(file, parseIfRead(read, file));
    return parsed.get(file) ?? null;
  };
  const resolve = (from: string, specifier: string): string | null => {
    const relative = specifier.startsWith('.') ? path.join(path.dirname(from), specifier) : null;
    const base = specifier.startsWith('@app/') ? `app/${specifier.slice(5)}` : relative;
    if (base === null) return null;
    return (
      EXTENSIONS.map((extension) => `${base}${extension}`).find(
        (file) => parsedOf(file) !== null,
      ) ?? null
    );
  };
  return { parsedOf, resolve };
};

const findDefinition = (
  state: GraphState,
  target: { file: string; name: string },
  depth = 0,
): string => {
  const tree = state.parsedOf(target.file) as t.File;
  if (depth >= DEPTH || declares(tree, target.name)) return target.file;
  for (const [specifier, local] of reexports(tree, target.name)) {
    const next = state.resolve(target.file, specifier);
    if (next === null) continue;
    const found = findDefinition(state, { file: next, name: local }, depth + 1);
    if (found !== next || declares(state.parsedOf(next) as t.File, local)) return found;
  }
  return target.file;
};

const collectImports = (state: GraphState, file: string): string[] => {
  const tree = state.parsedOf(file) as t.File;
  const files = nodesOfType(tree, 'ImportDeclaration').flatMap((declaration) => {
    const target =
      declaration.importKind === 'type' ? null : state.resolve(file, declaration.source.value);
    if (target === null) return [];
    return declaration.specifiers.flatMap((specifier) => {
      const name = importedName(specifier);
      if (name === '') return [];
      return name === null ? [target] : [findDefinition(state, { file: target, name })];
    });
  });
  return [...new Set(files)];
};

const wrappedCandidates = (local: t.VariableDeclarator): string[] => {
  const rendered = nodesOfType(local, 'JSXOpeningElement')
    .filter((element) => element.selfClosing && element.name.type === 'JSXIdentifier')
    .map((element) => (element.name as t.JSXIdentifier).name);
  const passed = nodesOfType(local, 'CallExpression').flatMap((call) =>
    call.arguments.flatMap((argument) => (argument.type === 'Identifier' ? [argument.name] : [])),
  );
  return [...rendered, ...passed];
};

const findComponent = (
  state: GraphState,
  target: { file: string; name: string },
  depth = 0,
): string | null => {
  if (depth >= DEPTH) return null;
  const tree = state.parsedOf(target.file) as t.File;
  const [first] = importedBindings(tree, target.name);
  if (first !== undefined) {
    const next = state.resolve(target.file, first[0]);
    return next === null ? null : findDefinition(state, { file: next, name: first[1] });
  }
  const local = localDeclarator(tree, target.name);
  if (local === undefined) return null;
  for (const candidate of wrappedCandidates(local)) {
    const found = findComponent(state, { file: target.file, name: candidate }, depth + 1);
    if (found !== null) return found;
  }
  return null;
};

export const moduleGraph = (read: SourceReader): Modules => {
  const state = makeGraphState(read);
  return {
    treeOf: state.parsedOf,
    resolve: state.resolve,
    importsOf: (file) => collectImports(state, file),
    componentOf: (file, name, depth = 0) => findComponent(state, { file, name }, depth),
  };
};

/** How many imports away each module is from the start, the start at 0. */
export const importDistances = (modules: Modules, start: string): Map<string, number> => {
  const distances = new Map([[start, 0]]);
  let frontier = [start];
  for (let depth = 1; frontier.length > 0; depth++) {
    frontier = [...new Set(frontier.flatMap((file) => modules.importsOf(file)))].filter(
      (file) => !distances.has(file),
    );
    for (const file of frontier) distances.set(file, depth);
  }
  return distances;
};
