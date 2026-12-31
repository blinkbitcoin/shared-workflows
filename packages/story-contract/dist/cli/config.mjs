import path from 'node:path';
import { parseImportConfig } from '../domain/config.mjs';
import { parseContractConfig } from '../domain/contract-config.mjs';
import { fail } from '../domain/errors.mjs';
import { USAGE } from './usage.mjs';
/** A module's default export; a module that does not load is a config error naming it. */
export const loadDefault = async (runtime, file) => {
    try {
        return (await runtime.loadModule(file)).default;
    }
    catch (error) {
        return fail('config', `cannot load ${file}: ${error.message}`);
    }
};
const orNull = (at, relative) => (relative === null ? null : at(relative));
const absoluteCoverage = (at, coverage) => {
    return {
        ...coverage,
        root: at(coverage.root),
        storyScript: at(coverage.storyScript),
        raw: at(coverage.raw),
        out: at(coverage.out),
        decisions: at(coverage.decisions),
        jest: orNull(at, coverage.jest),
        knip: orNull(at, coverage.knip),
    };
};
const absolute = (base, contract) => {
    const at = (relative) => path.resolve(base, relative);
    const { jest } = contract;
    return {
        ...contract,
        steps: at(contract.steps),
        strings: orNull(at, contract.strings),
        appMap: orNull(at, contract.appMap),
        overrides: at(contract.overrides),
        reports: at(contract.reports),
        flows: at(contract.flows),
        fixtureScript: at(contract.fixtureScript),
        fixtures: orNull(at, contract.fixtures),
        fixtureCatalog: orNull(at, contract.fixtureCatalog),
        declinedPatterns: orNull(at, contract.declinedPatterns),
        fixtureFlows: Object.fromEntries(Object.entries(contract.fixtureFlows).map(([name, flow]) => [name, at(flow)])),
        llmCache: at(contract.llmCache),
        coverage: contract.coverage === null ? null : absoluteCoverage(at, contract.coverage),
        jest: jest && {
            ...jest,
            stories: at(jest.stories),
            story: at(jest.story),
            config: orNull(at, jest.config),
        },
        namespaces: contract.namespaces === null
            ? null
            : { ...contract.namespaces, overrides: at(contract.namespaces.overrides) },
    };
};
/** Loads the consumer's config module; the paths in it are relative to the module. */
export const loadConfig = async (runtime, configPath) => {
    const file = path.resolve(runtime.cwd, configPath);
    const raw = await loadDefault(runtime, file);
    const config = parseImportConfig(raw);
    const base = path.dirname(file);
    const contract = raw.contract;
    return {
        config,
        base,
        outputDir: path.resolve(base, config.outputDir),
        contract: contract === undefined ? null : absolute(base, parseContractConfig(contract)),
    };
};
/** The config `--config` names; every command but help needs one. */
export const configOf = (args, runtime) => loadConfig(runtime, args.config ?? fail('usage', `${args.command} needs --config <path>\n\n${USAGE}`));
