/**
 * Which of the app's files a story runs, and by which texts it finds things on screen, noted
 * while `run --jest --record` asks for it (STORY_FILES_RUN, a directory): the compiled app adds
 * each file to a set the first time a function of it is called (runtime/jest-files-run.cjs),
 * the driver adds what it looks for, and a story that passes writes both.
 */
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

type Noting = { __storyFilesRun?: Set<string>; __storyLookedFor?: Set<string> };

const noting = globalThis as Noting;

/** From here on they are noted; called before any of the app is loaded. */
export const noteFilesRun = (): void => {
  if (!process.env.STORY_FILES_RUN) return;
  noting.__storyFilesRun = new Set();
  noting.__storyLookedFor = new Set();
};

/** Something looked for on screen, as a generated test writes it: its own, a fixture's, a way back. */
export const noteLookedFor = (target: { text: string } | { pattern: string }): void => {
  noting.__storyLookedFor?.add(
    'text' in target
      ? `text: ${JSON.stringify(target.text)}`
      : `pattern: ${JSON.stringify(target.pattern)}`,
  );
};

/** Leaves the note of the story that just passed: its test, and what ran in it. */
export const keepFilesRun = (): void => {
  const directory = process.env.STORY_FILES_RUN;
  if (!directory) return;
  const note = {
    test: expect.getState().testPath,
    files: [...(noting.__storyFilesRun ?? [])],
    lookedFor: [...(noting.__storyLookedFor ?? [])],
  };
  writeFileSync(join(directory, `${randomUUID()}.json`), JSON.stringify(note));
};
