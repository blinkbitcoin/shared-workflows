import { baseName, relativeSpecifier } from '../domain/paths.mjs';
import { assembleTest } from '../domain/proposal-module.mjs';
import { toBytes } from '../domain/text.mjs';
/*
 * Where proposals go for review, never into the live library: `<steps>/proposed/<batch>.mts`
 * with its test, `<overrides>/proposed/<scenario>.yaml`, and what failed a check, with why,
 * in `proposed/rejected/<batch>.md` beside each.
 */
export const PROPOSED = 'proposed';
export const REJECTED = 'rejected';
export const proposedDir = (directory) => `${directory}/${PROPOSED}`;
export const rejectedFile = (directory, batch) => `${proposedDir(directory)}/${REJECTED}/${batch}.md`;
export const moduleFile = (dirs, batch) => `${proposedDir(dirs.steps)}/${batch}.mts`;
/** The test file beside a step module: `x.mts` → `x.test.mts`. */
export const testFileOf = (module) => module.replace(/\.mts$/, '.test.mts');
const write = (fs, file, text) => fs.write(file, toBytes(text));
export const writeStepModule = async (fs, dirs, module) => {
    const file = moduleFile(dirs, module.batch);
    const here = proposedDir(dirs.steps);
    const test = assembleTest({
        batch: module.batch,
        testing: relativeSpecifier(here, dirs.testing),
        strings: dirs.strings === null ? null : relativeSpecifier(here, dirs.strings),
        appMap: dirs.appMap === null ? null : relativeSpecifier(here, dirs.appMap),
        module: `./${baseName(file)}`,
        cases: module.steps.flatMap((step) => step.cases),
    });
    await write(fs, file, module.text);
    await write(fs, testFileOf(file), test);
    return [file, testFileOf(file)];
};
export const writeOverrides = async (fs, directory, overrides) => {
    const files = overrides.valid.map((override) => `${proposedDir(directory)}/${override.file}`);
    await Promise.all(overrides.valid.map((override, index) => write(fs, files[index], overrides.render(override))));
    return files;
};
const rejectedEntry = ({ proposal, reason }) => `- **${reason}**\n\n  \`\`\`\n${proposal
    .split('\n')
    .map((line) => `  ${line}`)
    .join('\n')}\n  \`\`\``;
/** The rejected proposals of a batch with their reasons, or nothing when there are none. */
export const writeRejected = async (fs, file, report) => {
    if (report.rejected.length === 0)
        return [];
    const text = [
        `# Rejected proposals of ${report.batch}`,
        '',
        'Proposals that failed a check, with the reason. Kept for a person to read; nothing loads them.',
        '',
        ...report.rejected.map(rejectedEntry),
        '',
    ].join('\n');
    await write(fs, file, text);
    return [file];
};
