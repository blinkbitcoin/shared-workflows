import { createRequire } from 'node:module';
import { transformSync } from '@babel/core';
import { parse } from '@babel/parser';
import type * as t from '@babel/types';
import type { ChangeKind } from '../domain/affected.mts';
import type { ChangeReader } from '../ports/change-reader.mts';
import { loadingOf } from './babel-loading.mts';

/*
 * What kind of change a file had, by its syntax tree. A file of texts is an object of strings
 * and lists of strings (a language of the app, as a module or as JSON); any other is code,
 * whose types and comments no story can see.
 */

/** Each text of a file, by the keys that lead to it. */
type Texts = ReadonlyMap<string, string>;

const TYPESCRIPT = createRequire(import.meta.url).resolve('@babel/preset-typescript');
const READABLE = /\.([cm]?[jt]sx?|json)$/;
/** What the app fills into a text as it shows it: `{amount}`, `{name: string}`. */
const FILLED_IN = /\{[^{}]*\}/g;
const WORD = /[\p{L}\p{N}]/u;
/** What is left of any other way to fill a text in: `{{name}}`, a plural's cases, `%{name}`, `$t(`. */
const UNREAD = /[{}]|%\0|%(?:\d+\$)?[@sd]|\$t\(/;

const NO_TEXTS: Texts = new Map();

const stringOf = (node: t.Node): string | null => {
  if (node.type === 'StringLiteral') return node.value;
  return node.type === 'TemplateLiteral' && node.expressions.length === 0
    ? ((node.quasis[0] as t.TemplateElement).value.cooked as string)
    : null;
};

const keyOf = ({ key, computed }: t.ObjectProperty): string | null => {
  if (computed) return null;
  return key.type === 'Identifier' ? key.name : stringOf(key);
};

/** Several objects' texts as one; null when one of them holds anything else. */
const joined = (parts: readonly (Texts | null)[]): Texts | null =>
  parts.some((part) => part === null)
    ? null
    : new Map(parts.flatMap((part) => [...(part as Texts)]));

const textsOfProperty = (property: t.ObjectExpression['properties'][number], at: string) => {
  if (property.type !== 'ObjectProperty') return null;
  const key = keyOf(property);
  return key === null ? null : textsIn(property.value, `${at}/${key}`);
};

/** The texts of an object or a list of strings, or of such; null when it holds anything else. */
const textsIn = (node: t.Node, at = ''): Texts | null => {
  const text = stringOf(node);
  if (text !== null) return new Map([[at, text]]);
  if (node.type === 'ArrayExpression')
    return joined(node.elements.map((each, index) => each && textsIn(each, `${at}/${index}`)));
  return node.type === 'ObjectExpression'
    ? joined(node.properties.map((property) => textsOfProperty(property, at)))
    : null;
};

/** What a statement of a module of texts holds; null when it is no part of one. */
const STATEMENTS: {
  readonly [Type in t.Statement['type']]?: (
    statement: Extract<t.Statement, { type: Type }>,
  ) => Texts | null;
} = {
  ImportDeclaration: ({ importKind }) => (importKind === 'type' ? NO_TEXTS : null),
  ExportDefaultDeclaration: ({ declaration }) =>
    declaration.type === 'Identifier' ? NO_TEXTS : textsIn(declaration),
  VariableDeclaration: ({ declarations }) =>
    joined(declarations.map(({ init }) => (init ? textsIn(init) : null))),
};

const textsOfStatement = (statement: t.Statement): Texts | null =>
  (STATEMENTS[statement.type] as ((of: t.Statement) => Texts | null) | undefined)?.(statement) ??
  null;

const textsOf = (path: string, source: string): Texts | null => {
  const code = path.endsWith('.json') ? `export default ${source}` : source;
  // In a .ts file `<A>b` is a type, not an element.
  const plugins = path.endsWith('ts')
    ? (['typescript'] as const)
    : (['typescript', 'jsx'] as const);
  const { body } = parse(code, { sourceType: 'module', plugins: [...plugins] }).program;
  return joined(body.map(textsOfStatement));
};

/** The parts of a text a screen shows as they are written. */
const phrasesOf = (text: string): string[] =>
  text
    .split(FILLED_IN)
    .map((part) => part.trim())
    .filter((part) => WORD.test(part));

/** Every phrase of each text that is not in the other file as it is in this one. */
const changedTexts = (before: Texts, after: Texts): string[] =>
  [...new Set([...before.keys(), ...after.keys()])]
    .filter((key) => before.get(key) !== after.get(key))
    .flatMap((key) => [before.get(key), after.get(key)])
    .filter((text) => text !== undefined);

/** The code that runs, without its types, comments and layout. */
const running = (path: string, source: string): string =>
  transformSync(source, {
    filename: path,
    babelrc: false,
    configFile: false,
    comments: false,
    compact: true,
    presets: [[TYPESCRIPT, { allExtensions: true, isTSX: path.endsWith('x') }]],
  })?.code as string;

/** A change of texts, by the phrases a screen showed before it and shows after it. */
const textChange = (before: Texts, after: Texts): ChangeKind => {
  const changed = changedTexts(before, after);
  const phrases = changed.map(phrasesOf);
  // A text that is all filled in is on screen as nothing a story could be found by, and one
  // filled in another way as nothing known here.
  return phrases.every((parts) => parts.length > 0) &&
    !changed.some((text) => UNREAD.test(text.replaceAll(FILLED_IN, '\0')))
    ? { kind: 'texts', phrases: [...new Set(phrases.flat())] }
    : { kind: 'code' };
};

const codeChange = (path: string, before: string, after: string): ChangeKind => {
  const [was, is] = [running(path, before), running(path, after)];
  if (was === is) return { kind: 'nothing' };
  return { kind: loadingOf(was) === loadingOf(is) ? 'functions' : 'code' };
};

const read = (path: string, before: string, after: string): ChangeKind => {
  const [was, is] = [textsOf(path, before), textsOf(path, after)];
  return was !== null && is !== null ? textChange(was, is) : { kind: 'code' };
};

export const babelChangeReader: ChangeReader = {
  read: ({ path, before, after }, isTexts) => {
    if (before === null || after === null || !READABLE.test(path)) return { kind: 'code' };
    try {
      return isTexts ? read(path, before, after) : codeChange(path, before, after);
    } catch {
      // A file that cannot be read as what its name says is one nothing is known of.
      return { kind: 'code' };
    }
  },
};
