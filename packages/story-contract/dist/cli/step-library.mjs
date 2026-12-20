import { i18nStringCatalog, openStringCatalog } from '../adapters/i18n-string-catalog.mjs';
import { emptyAppMap, jsonAppMap } from '../adapters/json-app-map.mjs';
import { NO_DECLINED, parseDeclined } from '../domain/declined.mjs';
import { fail } from '../domain/errors.mjs';
import { parseFixtureCatalog } from '../domain/fixture-catalog.mjs';
import { stepDefinitionsOf } from '../domain/step-definition.mjs';
import { toText } from '../domain/text.mjs';
import { loadDefault } from './config.mjs';
const STEP_MODULE = /\.(?:mts|ts|mjs|js)$/;
const TEST_MODULE = /\.(?:test|spec)\./;
/** A module directly in the directory: subdirectories (`proposed/`) are not the library. */
const isStepModule = (file) => !file.includes('/') && STEP_MODULE.test(file) && !TEST_MODULE.test(file);
/**
 * Every step module directly in the directory (tests and subdirectories aside, so proposals
 * under `proposed/` stay out), in name order, as one list of steps.
 */
export const loadStepLibrary = async (runtime, directory) => {
    const files = (await runtime.fs.list(directory)).filter(isStepModule);
    if (files.length === 0)
        fail('invalid-step-library', `${directory} has no step modules`);
    const exported = await Promise.all(files.map((file) => loadDefault(runtime, `${directory}/${file}`)));
    return files.flatMap((file, index) => stepDefinitionsOf(file, exported[index]));
};
/** The app's strings from the configured module, or a catalog that has every text. */
export const loadStringCatalog = async (runtime, file) => file === null ? openStringCatalog() : i18nStringCatalog(await loadDefault(runtime, file));
/** The app map from the configured module, or one with no screens. */
export const loadAppMap = async (runtime, file) => file === null ? emptyAppMap() : jsonAppMap(await loadDefault(runtime, file));
/** What the consumer's fixtures make, from the configured catalog module; null for none. */
export const loadFixtureCatalog = async (runtime, file) => file === null ? null : parseFixtureCatalog(await loadDefault(runtime, file), file);
/** The patterns a reviewer declined, from the configured JSON file; none without one. */
export const loadDeclined = async (runtime, file) => {
    const bytes = file === null ? null : await runtime.fs.read(file);
    return bytes === null ? NO_DECLINED : parseDeclined(JSON.parse(toText(bytes)), String(file));
};
