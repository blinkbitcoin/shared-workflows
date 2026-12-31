/**
 * Which of the app's files a story runs, noted while `run --jest --record` asks for it
 * (STORY_FILES_RUN, a directory): the compiled app adds each file to a set the first time a
 * function of it is called (runtime/jest-files-run.cjs), and a story that passes writes it.
 */
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
const noting = globalThis;
/** From here on the files that run are noted; called before any of the app is loaded. */
export const noteFilesRun = () => {
    if (process.env.STORY_FILES_RUN)
        noting.__storyFilesRun = new Set();
};
/** Leaves the note of the story that just passed: its test, and what ran in it. */
export const keepFilesRun = () => {
    const directory = process.env.STORY_FILES_RUN;
    if (!directory)
        return;
    const note = {
        test: expect.getState().testPath,
        files: [...(noting.__storyFilesRun ?? [])],
    };
    writeFileSync(join(directory, `${randomUUID()}.json`), JSON.stringify(note));
};
