import { type Action, type Selector } from './ir.mts';
import { type RequirementKind } from './requirements.mts';
export type AppNavigator = {
    readonly name: string;
    /** `stack`, `tabs`, or the consumer's own word for it. */
    readonly kind: string;
    /** The route it is a screen of, or null for the root. */
    readonly host: string | null;
};
export type ScreenReach = {
    /** The screen the actions start on; null: the start, where a launch lands. */
    readonly from: string | null;
    readonly actions: readonly Action[];
    /**
     * The namespaces (`namespaces.mts`) the path holds for, such as `logged-out` for Home's
     * "Log in" button; absent, it holds for every scenario.
     */
    readonly namespaces?: readonly string[];
};
export type AppScreen = {
    readonly route: string;
    readonly navigator: string;
    /** Its title first, then any other name a story may use; may be empty. */
    readonly titles: readonly string[];
    /**
     * How to reach it: one path, or several (the first that holds for a scenario's namespace
     * is taken), or null when no path to it is known.
     */
    readonly reach: ScreenReach | readonly ScreenReach[] | null;
    /** What is on screen once it is up; the first is checked on arrival. */
    readonly landmarks: readonly Selector[];
    /** What a scenario reaching it needs (`backend:card`), its path's included. */
    readonly requires: readonly RequirementKind[];
};
export type AppMapData = {
    readonly navigators: readonly AppNavigator[];
    readonly screens: readonly AppScreen[];
};
export declare const EMPTY_APP_MAP: AppMapData;
/** A screen's paths, whichever way the map gives them. */
export declare const pathsOf: (screen: Pick<AppScreen, 'reach'>) => readonly ScreenReach[];
/** A consumer's app map, checked: every name it links resolves, and every path ends. */
export declare const parseAppMap: (raw: unknown) => AppMapData;
