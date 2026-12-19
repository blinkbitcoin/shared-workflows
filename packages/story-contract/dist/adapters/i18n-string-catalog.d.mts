import type { StringCatalog } from '../ports/string-catalog.mts';
/** Every string leaf of a nested object, depth first, in key order. */
export declare const stringsOf: (tree: unknown) => string[];
export declare const i18nStringCatalog: (tree: unknown) => StringCatalog;
/** A catalog that has every text, for a consumer that does not check its strings. */
export declare const openStringCatalog: () => StringCatalog;
