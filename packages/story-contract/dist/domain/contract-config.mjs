import { parseBackgroundConfig } from './background.mjs';
import { configRecord, configText } from './config.mjs';
import { parseCoverageConfig } from './coverage-config.mjs';
import { fail } from './errors.mjs';
import { parseJestConfig } from './jest-config.mjs';
import { DEFAULT_PROVIDER_ORDER } from './llm.mjs';
import { parseNamespaceConfig } from './namespaces.mjs';
import { categoryOf, requirementKind } from './requirements.mjs';
import { parseWebConfig } from './web-config.mjs';
const DEFAULTS = {
    platform: 'android',
    steps: 'adapter/steps',
    overrides: 'overrides',
    reports: 'reports',
    fixtureScript: 'adapter/fixtures/run-fixture.js',
    llmCache: '.cache/llm',
};
const optionalText = (fields, key) => fields[key] === undefined ? null : configText(fields, key);
const toRule = (value, index) => {
    const fields = configRecord(value, `contract.noShots[${index}]`);
    return {
        match: configText(fields, 'match'),
        requires: requirementKind(fields.requires, `contract.noShots[${index}]`),
    };
};
const noShotRules = (value) => {
    if (value === undefined)
        return [];
    return Array.isArray(value)
        ? value.map(toRule)
        : fail('config', 'contract.noShots must be a list of { match, requires }');
};
const textList = (value, key, fallback) => {
    if (value === undefined)
        return [...fallback];
    const list = Array.isArray(value) ? value : [];
    return list.length > 0 && list.every((item) => typeof item === 'string')
        ? list
        : fail('config', `contract.${key} must be a list of names`);
};
/** What `available` may name: what a setup can have, never a device or a platform. */
const SUPPLIED = new Set(['backend', 'credentials']);
const availableOf = (value) => {
    if (value === undefined)
        return new Set();
    if (!Array.isArray(value))
        return fail('config', 'contract.available must be a list');
    return new Set(value.map((item) => {
        const kind = requirementKind(item, 'contract.available');
        return SUPPLIED.has(categoryOf(kind))
            ? kind
            : fail('config', `contract.available: "${kind}" is a device or platform, not something a setup has`);
    }));
};
const textRecord = (value, key) => {
    if (value === undefined)
        return {};
    const fields = configRecord(value, `contract.${key}`);
    return Object.fromEntries(Object.keys(fields).map((name) => [name, configText(fields, name)]));
};
const runConfig = (value) => {
    const fields = value === undefined ? {} : configRecord(value, 'contract.run');
    return {
        command: configText(fields, 'command', 'maestro'),
        env: textRecord(fields.env, 'run.env'),
        passEnv: textList(fields.passEnv, 'run.passEnv', []),
    };
};
export const parseContractConfig = (raw) => {
    const fields = configRecord(raw, 'contract');
    const namespaces = parseNamespaceConfig(fields.namespaces);
    return {
        platform: configText(fields, 'platform', DEFAULTS.platform),
        available: availableOf(fields.available),
        steps: configText(fields, 'steps', DEFAULTS.steps),
        strings: optionalText(fields, 'strings'),
        appMap: optionalText(fields, 'appMap'),
        overrides: configText(fields, 'overrides', DEFAULTS.overrides),
        reports: configText(fields, 'reports', DEFAULTS.reports),
        flows: configText(fields, 'flows'),
        fixtureScript: configText(fields, 'fixtureScript', DEFAULTS.fixtureScript),
        fixtures: optionalText(fields, 'fixtures'),
        fixtureCatalog: optionalText(fields, 'fixtureCatalog'),
        declinedPatterns: optionalText(fields, 'declinedPatterns'),
        fixtureFlows: textRecord(fields.fixtureFlows, 'fixtureFlows'),
        run: runConfig(fields.run),
        smoke: fields.smoke === undefined ? null : textList(fields.smoke, 'smoke', []),
        noShotRules: noShotRules(fields.noShots),
        namespaces,
        background: parseBackgroundConfig(fields.background, namespaces),
        coverage: parseCoverageConfig(fields.coverage),
        jest: parseJestConfig(fields.jest),
        web: parseWebConfig(fields.web),
        llmProviders: textList(fields.llmProviders, 'llmProviders', DEFAULT_PROVIDER_ORDER),
        llmCache: configText(fields, 'llmCache', DEFAULTS.llmCache),
        format: fields.format === undefined ? null : textList(fields.format, 'format', []),
    };
};
