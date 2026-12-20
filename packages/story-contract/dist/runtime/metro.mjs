import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCoverageConfig } from '../domain/coverage-config.mjs';
import { fail } from '../domain/errors.mjs';
import { escapeRegex } from '../domain/text.mjs';
export const SETTINGS_ENV = 'STORY_COVERAGE_TRANSFORMER';
const RUNTIME = fileURLToPath(new URL('../../runtime/', import.meta.url));
export const COVERAGE_ENTRY = path.join(RUNTIME, 'coverage-entry.cjs');
export const COVERAGE_TRANSFORMER = fileURLToPath(import.meta.url.replace(/metro(\.m[tj]s)$/, 'metro-transformer$1'));
/** A block-list pattern that would block the coverage module, made to let its folder past. */
const letPast = (pattern) => pattern.test(COVERAGE_ENTRY)
    ? new RegExp(`(?!${escapeRegex(RUNTIME)})(?:${pattern.source})`, pattern.flags)
    : pattern;
const blockListOf = (config) => {
    const blockList = config.resolver?.blockList ?? [];
    return (Array.isArray(blockList) ? blockList : [blockList]).map(letPast);
};
const settingsOf = (config, options) => {
    const { contract } = (options.config ?? {});
    const coverage = parseCoverageConfig(contract?.coverage) ??
        fail('config', 'STORY_COVERAGE=1 needs contract.coverage');
    return {
        upstream: config.transformer?.babelTransformerPath ??
            fail('config', 'STORY_COVERAGE=1 needs the Metro config to name its babelTransformerPath'),
        root: path.resolve(options.configDir, coverage.root),
        include: coverage.include,
        exclude: coverage.exclude,
        url: options.url,
        entry: COVERAGE_ENTRY,
        main: options.main,
    };
};
export const withStoryCoverage = (config, options) => {
    process.env[SETTINGS_ENV] = JSON.stringify(settingsOf(config, options));
    return {
        ...config,
        transformer: { ...config.transformer, babelTransformerPath: COVERAGE_TRANSFORMER },
        resolver: { ...config.resolver, blockList: blockListOf(config) },
    };
};
