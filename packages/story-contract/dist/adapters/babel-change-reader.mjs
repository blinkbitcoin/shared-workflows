import { createRequire } from 'node:module';
import { transformSync } from '@babel/core';
import { parse } from '@babel/parser';
import { loadingOf } from './babel-loading.mjs';
const TYPESCRIPT = createRequire(import.meta.url).resolve('@babel/preset-typescript');
const READABLE = /\.([cm]?[jt]sx?|json)$/;
/** What the app fills into a text as it shows it: `{amount}`, `{name: string}`. */
const FILLED_IN = /\{[^{}]*\}/g;
const WORD = /[\p{L}\p{N}]/u;
/** What is left of any other way to fill a text in: `{{name}}`, a plural's cases, `%{name}`, `$t(`. */
const UNREAD = /[{}]|%\0|%(?:\d+\$)?[@sd]|\$t\(/;
const NO_TEXTS = new Map();
const stringOf = (node) => {
    if (node.type === 'StringLiteral')
        return node.value;
    return node.type === 'TemplateLiteral' && node.expressions.length === 0
        ? node.quasis[0].value.cooked
        : null;
};
const keyOf = ({ key, computed }) => {
    if (computed)
        return null;
    return key.type === 'Identifier' ? key.name : stringOf(key);
};
/** Several objects' texts as one; null when one of them holds anything else. */
const joined = (parts) => parts.some((part) => part === null)
    ? null
    : new Map(parts.flatMap((part) => [...part]));
const textsOfProperty = (property, at) => {
    if (property.type !== 'ObjectProperty')
        return null;
    const key = keyOf(property);
    return key === null ? null : textsIn(property.value, `${at}/${key}`);
};
/** The texts of an object or a list of strings, or of such; null when it holds anything else. */
const textsIn = (node, at = '') => {
    const text = stringOf(node);
    if (text !== null)
        return new Map([[at, text]]);
    if (node.type === 'ArrayExpression')
        return joined(node.elements.map((each, index) => each && textsIn(each, `${at}/${index}`)));
    return node.type === 'ObjectExpression'
        ? joined(node.properties.map((property) => textsOfProperty(property, at)))
        : null;
};
/** What a statement of a module of texts holds; null when it is no part of one. */
const STATEMENTS = {
    ImportDeclaration: ({ importKind }) => (importKind === 'type' ? NO_TEXTS : null),
    ExportDefaultDeclaration: ({ declaration }) => declaration.type === 'Identifier' ? NO_TEXTS : textsIn(declaration),
    VariableDeclaration: ({ declarations }) => joined(declarations.map(({ init }) => (init ? textsIn(init) : null))),
};
const textsOfStatement = (statement) => STATEMENTS[statement.type]?.(statement) ??
    null;
const textsOf = (path, source) => {
    const code = path.endsWith('.json') ? `export default ${source}` : source;
    // In a .ts file `<A>b` is a type, not an element.
    const plugins = path.endsWith('ts')
        ? ['typescript']
        : ['typescript', 'jsx'];
    const { body } = parse(code, { sourceType: 'module', plugins: [...plugins] }).program;
    return joined(body.map(textsOfStatement));
};
/** The parts of a text a screen shows as they are written. */
const phrasesOf = (text) => text
    .split(FILLED_IN)
    .map((part) => part.trim())
    .filter((part) => WORD.test(part));
/** Every phrase of each text that is not in the other file as it is in this one. */
const changedTexts = (before, after) => [...new Set([...before.keys(), ...after.keys()])]
    .filter((key) => before.get(key) !== after.get(key))
    .flatMap((key) => [before.get(key), after.get(key)])
    .filter((text) => text !== undefined);
/** The code that runs, without its types, comments and layout. */
const running = (path, source) => transformSync(source, {
    filename: path,
    babelrc: false,
    configFile: false,
    comments: false,
    compact: true,
    presets: [[TYPESCRIPT, { allExtensions: true, isTSX: path.endsWith('x') }]],
})?.code;
/** A change of texts, by the phrases a screen showed before it and shows after it. */
const textChange = (before, after) => {
    const changed = changedTexts(before, after);
    const phrases = changed.map(phrasesOf);
    // A text that is all filled in is on screen as nothing a story could be found by, and one
    // filled in another way as nothing known here.
    return phrases.every((parts) => parts.length > 0) &&
        !changed.some((text) => UNREAD.test(text.replaceAll(FILLED_IN, '\0')))
        ? { kind: 'texts', phrases: [...new Set(phrases.flat())] }
        : { kind: 'code' };
};
const codeChange = (path, before, after) => {
    const [was, is] = [running(path, before), running(path, after)];
    if (was === is)
        return { kind: 'nothing' };
    return { kind: loadingOf(was) === loadingOf(is) ? 'functions' : 'code' };
};
const read = (path, before, after) => {
    const [was, is] = [textsOf(path, before), textsOf(path, after)];
    return was !== null && is !== null ? textChange(was, is) : { kind: 'code' };
};
export const babelChangeReader = {
    read: ({ path, before, after }, isTexts) => {
        if (before === null || after === null || !READABLE.test(path))
            return { kind: 'code' };
        try {
            return isTexts ? read(path, before, after) : codeChange(path, before, after);
        }
        catch {
            // A file that cannot be read as what its name says is one nothing is known of.
            return { kind: 'code' };
        }
    },
};
