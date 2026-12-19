import type { AppMap } from '../ports/app-map.mts';
export declare const jsonAppMap: (raw: unknown) => AppMap;
/** A map with no screens, for a consumer without one: every navigation step is declined. */
export declare const emptyAppMap: () => AppMap;
