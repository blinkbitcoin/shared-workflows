import type { Action, AppMapData, ScreenReach } from '../../dsl/index.mts';
import type { NavigationSource } from './navigators.mts';
import type { Overrides } from './overrides.mts';
import type { Label, Trigger } from './triggers.mts';
/** A control of a screen that opens another. */
export type Edge = {
    readonly host: string;
    readonly route: string;
    readonly label: Label;
};
export type MapInput = {
    readonly navigation: NavigationSource;
    readonly edges: readonly Edge[];
    readonly overrides: Overrides;
    readonly string: (key: string) => string;
};
/** A text control is scrolled to first (a long list); a labelled icon is tapped. */
export declare const actionsOf: (label: Label, string: (key: string) => string) => Action[];
export declare const hostsOf: (distances: ReadonlyMap<string, ReadonlyMap<string, number>>) => Map<string, string>;
/** Every screen's controls, from the modules each hosts. */
export declare const edgesOf: (hosts: ReadonlyMap<string, string>, triggers: (file: string) => readonly Trigger[]) => Edge[];
type Reaches = Map<string, ScreenReach>;
/** The paths found breadth first from the start; the overlay's replace any found. */
export declare const reachesOf: (input: MapInput) => Reaches;
/** The map, navigators and screens in source order. */
export declare const buildAppMap: (input: MapInput) => AppMapData;
export {};
