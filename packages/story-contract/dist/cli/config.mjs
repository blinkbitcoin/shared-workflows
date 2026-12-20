import path from 'node:path';
import { parseImportConfig } from '../domain/config.mjs';
import { parseContractConfig } from '../domain/contract-config.mjs';
import { fail } from '../domain/errors.mjs';
import { USAGE } from './args.mjs';
/** A module's default export; a module that does not load is a config error naming it. */
export const loadDefault = async (runtime, file) => {
    try {
        return (await runtime.loadModule(file)).default;
    }
    catch (error) {
        return fail('config', `cannot load ${file}: ${error.message}`);
    }
};
const absoluteCoverage = (at, coverage) => {
    const optional = (relative) => (relative === null ? null : at(relative));
    return {
        ...coverage,
        root: at(coverage.root),
        storyScript: at(coverage.storyScript),
        raw: at(coverage.raw),
        out: at(coverage.out),
        decisions: at(coverage.decisions),
        jest: optional(coverage.jest),
        knip: optional(coverage.knip),
    };
};
const absolute = (base, contract) => {
    const at = (relative) => path.resolve(base, relative);
    return {
        ...contract,
        steps: at(contract.steps),
        strings: contract.strings === null ? null : at(contract.strings),
        appMap: contract.appMap === null ? null : at(contract.appMap),
        overrides: at(contract.overrides),
        reports: at(contract.reports),
        flows: at(contract.flows),
        fixtureScript: at(contract.fixtureScript),
        fixtures: contract.fixtures === null ? null : at(contract.fixtures),
        fixtureCatalog: contract.fixtureCatalog === null ? null : at(contract.fixtureCatalog),
        declinedPatterns: contract.declinedPatterns === null ? null : at(contract.declinedPatterns),
        fixtureFlows: Object.fromEntries(Object.entries(contract.fixtureFlows).map(([name, flow]) => [name, at(flow)])),
        llmCache: at(contract.llmCache),
        coverage: contract.coverage === null ? null : absoluteCoverage(at, contract.coverage),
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
