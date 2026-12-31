import { type NodePath, type PluginObj, types as t, transformSync } from '@babel/core';

/*
 * What a module does as it loads, as code: the insides of its functions left out, and with
 * them the functions, imports and plain values that nothing but those insides use. Two
 * versions of a file alike in this differ in what a call of one of its functions does, and a
 * record of who called one says whom that concerns. Of a difference in this it says nothing.
 */

type Binding = NonNullable<ReturnType<NodePath['scope']['getBinding']>>;

const isMocks = (path: NodePath): boolean =>
  path.findParent(
    (up) => up.isCallExpression() && (up.get('callee') as NodePath).matchesPattern('jest.mock'),
  ) !== null;

/**
 * Whether a function's inside counts as loading. TypeScript builds an enum in a function called
 * where it is written, and what `jest.mock` makes a module of is not noted when it runs.
 */
const runsOnLoading = (fn: NodePath): boolean =>
  (fn.key === 'callee' && fn.parentPath?.isCallExpression() === true) || isMocks(fn);

/** Whether a place is inside a function that some later call runs. */
const isLater = (path: NodePath): boolean =>
  path.findParent((up) => up.isFunction() && !runsOnLoading(up)) !== null;

const isExported = (use: NodePath): boolean =>
  use.isExportDeclaration() ||
  use.parentPath?.isExportSpecifier() === true ||
  use.parentPath?.isExportDefaultDeclaration() === true;

/** What a name of the module stands for, as far as its loading goes. */
const kindOf = ({ kind, path }: Binding): 'function' | 'plain' | 'other' => {
  if (kind === 'module') return 'plain';
  if (path.isFunctionDeclaration()) return 'function';
  if (!path.isVariableDeclarator() || !t.isIdentifier(path.node.id)) return 'other';
  const { init } = path.node;
  if (t.isFunction(init)) return 'function';
  return !init || path.scope.isPure(init, true) ? 'plain' : 'other';
};

/** Whether only the insides of functions can tell a name's meaning; an exported function is called. */
const isForLater = (binding: Binding): boolean => {
  const kind = kindOf(binding);
  const uses = binding.referencePaths.filter((use) => !isLater(use));
  return kind === 'function' ? uses.every(isExported) : kind === 'plain' && uses.length === 0;
};

const onlyLoading = (): PluginObj => ({
  visitor: {
    Program: (program) => {
      const imports = program
        .get('body')
        .filter((one) => one.isImportDeclaration() && one.node.specifiers.length > 0);
      const later = Object.values(program.scope.bindings).filter(isForLater);
      for (const { path } of later) path.remove();
      // Without its last name an import is one for what the module does, which it was not.
      for (const one of imports)
        if (one.isImportDeclaration() && one.node.specifiers.length === 0) one.remove();
      program.traverse({
        Function: (fn) => {
          if (runsOnLoading(fn)) return;
          fn.node.params = [];
          fn.node.body = t.blockStatement([]);
          fn.skip();
        },
      });
    },
  },
});

/** `code` is JavaScript, with JSX or without. */
export const loadingOf = (code: string): string =>
  transformSync(code, {
    babelrc: false,
    configFile: false,
    comments: false,
    compact: true,
    parserOpts: { plugins: ['jsx'] },
    plugins: [onlyLoading],
  })?.code as string;
