import { fail } from '../domain/errors.mjs';
import { recordJson } from '../domain/files-record.mjs';
import { textsOfTest } from '../domain/story-texts.mjs';
import { toBytes, toText } from '../domain/text.mjs';
/*
 * `run --jest --record`: each story that passes leaves a file that says which of the app's
 * files it ran and what it looked for (src/jest/files-run.ts); together they are <reports>/files-run.json, by which
 * a later `--affected` picks a change's stories.
 */
export const RECORD_FILE = 'files-run.json';
/** Tells the Jest configuration and the stories to note the files, and where. */
export const FILES_RUN_ENV = 'STORY_FILES_RUN';
/** What each test noted, by the test's path, on every phone it ran as. */
export const filesRunIn = async ({ fs }, directory) => {
    const ran = new Map();
    for (const name of await fs.list(directory)) {
        const note = JSON.parse(toText((await fs.read(`${directory}/${name}`))));
        const noted = ran.get(note.test) ?? { files: new Set(), texts: new Set() };
        for (const file of note.files)
            noted.files.add(file);
        for (const text of textsOfTest(note.lookedFor.join('\n')))
            noted.texts.add(text);
        ran.set(note.test, noted);
    }
    return ran;
};
/**
 * Each story's files, or its texts. One that was red on a phone stopped where it failed: nothing is known of
 * the rest of it, so it is left out, and a later run takes it whatever changed.
 */
const byStory = (rows, ran, what) => {
    const red = new Set(rows.filter(({ status }) => status === 'red').map(({ name }) => name));
    return Object.fromEntries(rows
        .filter(({ name }) => !red.has(name))
        .map(({ name, file }) => [name, [...(ran.get(file)?.[what] ?? [])].toSorted()]));
};
export const writeRecord = async (runtime, reports, { rows, ran }) => {
    const head = await runtime.runner.run('git', ['rev-parse', 'HEAD'], { cwd: runtime.cwd });
    if (head.code !== 0)
        fail('config', 'run --record needs the commit, and git names none');
    const record = {
        commit: head.stdout.trim(),
        run: byStory(rows, ran, 'files'),
        texts: byStory(rows, ran, 'texts'),
    };
    await runtime.fs.write(`${reports}/${RECORD_FILE}`, toBytes(recordJson(record)));
};
