import { type AppMapData, type AppScreen } from './app-map.mts';
import type { Action } from './ir.mts';
import type { RequirementKind } from './requirements.mts';
export type Navigation = {
    readonly kind: 'route';
    readonly screen: AppScreen;
    readonly actions: readonly Action[];
    readonly requires: readonly RequirementKind[];
} | {
    readonly kind: 'none';
    readonly reason: string;
};
/** The reasons a navigation step is declined, which the reports group screens by. */
export declare const NOT_IN_MAP = "screen not in the app map";
export declare const NO_PATH = "no path to the screen in the app map";
export declare const AMBIGUOUS = "screen name is ambiguous in the app map";
/** Declined because the screen's paths hold only for other namespaces than the scenario's. */
export declare const noPathFor: (namespace: string | null) => string;
/** A screen name as stories and maps are compared: lower case, no "the …" or "… screen". */
export declare const screenKey: (value: string) => string;
/** How a scenario in the namespace (null: none) reaches the screen a story names, or why not. */
export declare const navigation: (map: AppMapData, name: string, namespace: string | null) => Navigation;
/** The map as the proposer is shown it: one line per navigator, then one per screen. */
export declare const renderAppMap: (map: AppMapData) => string;
