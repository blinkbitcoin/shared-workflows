import { type Override } from '../domain/override.mts';
import type { FileSystem } from '../ports/file-system.mts';
import type { OverrideStore } from '../ports/override-store.mts';
/**
 * Overrides as YAML files directly in one directory (`<story id>--<scenario slug>.yaml`);
 * subdirectories, such as the proposals in `proposed/`, are not read.
 */
export type YamlOverrideOptions = {
    readonly fs: FileSystem;
    readonly directory: string;
};
export declare const yamlOverrideStore: (options: YamlOverrideOptions) => OverrideStore;
/**
 * An override as its YAML file: the scenario hash it was checked against, its requirements,
 * its actions one per line in flow style, as a person would write them.
 */
export declare const renderOverride: (override: Override) => string;
