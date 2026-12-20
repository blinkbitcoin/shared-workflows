import { stepsOf } from '../domain/coverage.mjs';
import { coverageGaps, parseDecisions, parseKnip, } from '../domain/coverage-gaps.mjs';
import { mergeSessions, sessionsByStory, summarize, totalsOf, } from '../domain/coverage-merge.mjs';
import { fail } from '../domain/errors.mjs';
import { globBase, scopeMatcher } from '../domain/glob.mjs';
import { toBytes, toText } from '../domain/text.mjs';
/**
 * The variant a story's coverage is for: its flow stem (`<namespace>/<area>/<id>--<slug>`, or
 * `<area>/<id>--<slug>`) without the area, as a run names it.
 */
export const variantOfStory = (story) => {
    const parts = story.split('/');
    return [...parts.slice(0, -2), parts.at(-1)].join('/');
};
export const GAPS_FILE = 'e2e-gaps.md';
export const STORIES_FILE = 'stories.json';
const readJson = async (fs, file) => {
    const bytes = file === null ? null : await fs.read(file);
    if (bytes === null)
        return null;
    try {
        return JSON.parse(toText(bytes));
    }
    catch (error) {
        return fail('config', `${file} is not JSON: ${error.message}`);
    }
};
const relativeTo = (root) => (file) => file.startsWith(`${root}/`) ? file.slice(root.length + 1) : file;
/** Every file in scope, relative to the root: listed under each include glob's base. */
const scopeFiles = async (fs, coverage) => {
    const inScope = scopeMatcher(coverage);
    const listed = await Promise.all(coverage.include.map(async (glob) => {
        const base = globBase(glob);
        const under = await fs.list(base === '' ? coverage.root : `${coverage.root}/${base}`);
        return under.map((file) => (base === '' ? file : `${base}/${file}`));
    }));
    return [...new Set(listed.flat().filter(inScope))].toSorted();
};
/** Each file's summary with its path relative to the root, only those in scope. */
const summariesIn = (files, coverage) => {
    const relative = relativeTo(coverage.root);
    const inScope = scopeMatcher(coverage);
    return files
        .map((file) => ({ ...summarize(file), path: relative(file.path) }))
        .filter((summary) => inScope(summary.path));
};
const jestOf = async (deps, coverage) => {
    const raw = await readJson(deps.fs, coverage.jest);
    if (coverage.jest !== null && raw === null)
        deps.logger.warn(`coverage: no Jest report at ${coverage.jest}, so none to compare with`);
    if (raw === null)
        return null;
    const files = Object.values(raw);
    return new Map(summariesIn(files, coverage).map((summary) => [summary.path, summary]));
};
const knipOf = async (deps, coverage) => {
    const raw = await readJson(deps.fs, coverage.knip);
    if (coverage.knip !== null && raw === null)
        deps.logger.warn(`coverage: no knip report at ${coverage.knip}, so none to compare with`);
    return raw === null ? null : parseKnip(raw);
};
/** The files of which something ran. */
const ran = (summaries) => summaries.filter((file) => file.statements.covered > 0);
const pathsOf = (summaries) => summaries.map((file) => file.path);
/** Each session as its story's steps ran it (`stepsOf`): setup and starting state left out. */
const stepsOnly = (sessions) => sessions.map((session) => ({ ...session, files: stepsOf(session) }));
const storyCoverage = (sessions, loaded, { coverage, result, }) => {
    const merged = (all) => ran(summariesIn(mergeSessions(all, loaded.maps).files, coverage));
    const steps = merged(stepsOnly(sessions));
    const reached = new Set(pathsOf(steps));
    return {
        result,
        steps: { ...totalsOf(steps), paths: pathsOf(steps) },
        startOnly: pathsOf(merged(sessions)).filter((file) => !reached.has(file)),
    };
};
const storiesOf = (loaded, coverage, results) => Object.fromEntries([...sessionsByStory(loaded.sessions)].map(([story, sessions]) => [
    story,
    storyCoverage(sessions, loaded, {
        coverage,
        result: results.get(variantOfStory(story)) ?? null,
    }),
]));
/** The green stories, and the files their steps ran between them. */
const greenOf = (stories) => {
    const green = Object.values(stories).filter((story) => story.result === 'green');
    return {
        stories: green.length,
        files: new Set(green.flatMap((story) => story.steps.paths)).size,
    };
};
/** The text of each loaded file with a function no story called: what keys those functions. */
const sourcesOf = async (fs, root, summaries) => {
    const files = summaries.filter((file) => file.functions.some((fn) => fn.hits === 0));
    const texts = await Promise.all(files.map((file) => fs.read(`${root}/${file.path}`)));
    return new Map(files.flatMap((file, index) => {
        const bytes = texts[index];
        return bytes === null || bytes === undefined ? [] : [[file.path, toText(bytes)]];
    }));
};
const NOTHING = 'no coverage collected: run the flows with `run --coverage` against `fixtures --coverage`, on an app Metro bundled with STORY_COVERAGE=1';
/** What any part of any flow ran, by path: what tells a gap that setup alone reached. */
const everythingRan = (loaded, coverage) => new Map(ran(summariesIn(mergeSessions(loaded.sessions, loaded.maps).files, coverage)).map((file) => [
    file.path,
    file,
]));
export const reportCoverage = async (deps, { coverage, reports, results = new Map() }) => {
    const loaded = await deps.store.load();
    if (loaded.sessions.length === 0)
        fail('coverage', NOTHING);
    const merged = mergeSessions(stepsOnly(loaded.sessions), loaded.maps);
    const reached = ran(summariesIn(merged.files, coverage));
    const reachedPaths = new Set(pathsOf(reached));
    const relative = relativeTo(coverage.root);
    // istanbul's reports: what the stories' own steps ran.
    await deps.reporter.write(merged.files.filter((file) => reachedPaths.has(relative(file.path))), coverage.out);
    const stories = storiesOf(loaded, coverage, results);
    await deps.fs.write(`${coverage.out}/${STORIES_FILE}`, toBytes(`${JSON.stringify(stories, null, 2)}\n`));
    const scope = await scopeFiles(deps.fs, coverage);
    const report = {
        scope: scope.length,
        loaded: totalsOf(reached),
        stories: Object.keys(stories).length,
        green: greenOf(stories),
        superseded: merged.superseded.map(relative),
        gaps: coverageGaps({
            scope,
            loaded: reached,
            sources: await sourcesOf(deps.fs, coverage.root, reached),
            setup: everythingRan(loaded, coverage),
            jest: await jestOf(deps, coverage),
            knip: await knipOf(deps, coverage),
            decisions: parseDecisions(await readJson(deps.fs, coverage.decisions)),
        }),
    };
    await deps.fs.write(`${reports}/${GAPS_FILE}`, toBytes(deps.renderGaps(report)));
    return report;
};
