import { type t } from './ast.mts';
export type Label = {
    readonly by: 'text' | 'a11y';
    readonly key: string;
};
export type Trigger = {
    readonly route: string;
    readonly label: Label;
};
/** The controls of the module that open a screen, in source order. */
export declare const triggersOf: (file: t.File) => Trigger[];
