import { type t } from './ast.mts';
export type NavigatorSource = {
    readonly name: string;
    /** `tabs` for a tab navigator, `stack` for any other. */
    readonly kind: 'stack' | 'tabs';
    /** The component that renders it, which another navigator's screen may name. */
    readonly component: string | null;
    /** Its `initialRouteName` when that is a literal, else its first screen's route. */
    readonly initial: string | null;
};
export type ScreenSource = {
    readonly route: string;
    readonly navigator: string;
    /** The component the screen renders, as the module names it. */
    readonly component: string | null;
    /** The translation keys its title may take, in source order. */
    readonly titles: readonly string[];
    /** Whether a header shows its title. */
    readonly header: boolean;
    /** The translation key of its tab's accessibility label, on a tab navigator. */
    readonly tabLabel: string | null;
};
export type NavigationSource = {
    readonly navigators: readonly NavigatorSource[];
    readonly screens: readonly ScreenSource[];
};
/** The options object a screen gives, literal or returned by a function; null for any other. */
export declare const optionsObject: (node: t.Node | undefined) => t.ObjectExpression | null;
/** The navigators the module declares and their screens, in source order. */
export declare const readNavigation: (file: t.File) => NavigationSource;
