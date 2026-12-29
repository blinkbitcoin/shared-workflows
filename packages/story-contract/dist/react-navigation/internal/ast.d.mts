import type * as t from '@babel/types';
export type { t };
/** A TypeScript or TSX module as a tree. */
export declare const parseModule: (code: string) => t.File;
/** Every node under the root, the root included, depth first, in source order. */
export declare const nodesOf: (root: t.Node) => t.Node[];
/** The nodes of one type under the root. */
export declare const nodesOfType: <Type extends t.Node['type']>(root: t.Node, type: Type) => Extract<t.Node, {
    type: Type;
}>[];
/** `LL.A.b()`, a translation with no arguments, as its key `A.b`; anything else is null. */
export declare const translationKey: (node: t.Node | null | undefined) => string | null;
/** Every translation key the expression calls for, in source order. */
export declare const translationKeys: (node: t.Node) => string[];
/** A JSX element's attributes by name, with the expressions they hold. */
export declare const attributesOf: (element: t.JSXOpeningElement) => Map<string, t.Node>;
/** `Name.Member` in JSX (`RootNavigator.Screen`) as its two parts, or null. */
export declare const memberName: (element: t.JSXOpeningElement) => readonly [string, string] | null;
/** A string literal's value, or null. */
export declare const stringOf: (node: t.Node | undefined) => string | null;
/** The object of an object property by its name, the value of each other kind skipped. */
export declare const propertiesOf: (object: t.ObjectExpression) => Map<string, t.Node>;
