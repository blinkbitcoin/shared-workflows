import { parse, stringify } from 'yaml';
import { fail } from '../domain/errors.mjs';
import { parseOverride } from '../domain/override.mjs';
import { toText } from '../domain/text.mjs';
const parseYaml = (file, text) => {
    try {
        return parse(text);
    }
    catch (error) {
        return fail('invalid-override', `${file}: ${error.message.split('\n', 1)[0]}`);
    }
};
const readOverride = async ({ fs, directory }, file) => {
    const bytes = (await fs.read(`${directory}/${file}`)) ?? new Uint8Array();
    return parseOverride(file, parseYaml(file, toText(bytes)));
};
export const yamlOverrideStore = (options) => ({
    load: async () => {
        const files = (await options.fs.list(options.directory)).filter((file) => !file.includes('/') && file.endsWith('.yaml'));
        return Promise.all(files.map((file) => readOverride(options, file)));
    },
});
/**
 * An override as its YAML file: the scenario hash it was checked against, its requirements,
 * its actions one per line in flow style, as a person would write them.
 */
export const renderOverride = (override) => [
    `hash: ${override.hash}`,
    ...(override.requirements.length === 0
        ? []
        : [`requires: [${override.requirements.map((item) => item.kind).join(', ')}]`]),
    'actions:',
    ...override.actions.map((action) => `  - ${stringify(action, { collectionStyle: 'flow', lineWidth: 0 }).trim()}`),
    '',
].join('\n');
