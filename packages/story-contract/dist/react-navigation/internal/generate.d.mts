import type { AppMapData } from '../../dsl/index.mts';
import { type SourceReader } from './modules.mts';
export declare const NAVIGATION = "app/navigation/root-navigator.tsx";
export declare const OUTPUT = "user-stories/adapter/app-map.json";
export declare const OVERRIDES = "user-stories/adapter/app-map.overrides.json";
export type Strings = (key: string) => string;
/** The map the app's source and the overlay give, checked as the library reads it. */
export declare const generateAppMap: (read: SourceReader, string: Strings) => AppMapData;
export declare const renderAppMap: (map: AppMapData) => string;
/**
 * How many screens there are, how many have a path (for some kind of account, or any), and
 * how many of those the overlay gives.
 */
export declare const summary: (map: AppMapData, overridden: ReadonlySet<string>) => string;
export type Io = {
    readonly read: SourceReader;
    readonly write: (file: string, text: string) => void;
    readonly out: (line: string) => void;
    readonly err: (line: string) => void;
};
/** Writes the map, or under `--check` fails when the committed one differs; the exit code. */
export declare const runAppMap: (args: readonly string[], io: Io, string: Strings) => number;
