import { PHASES, parseCoveragePost, } from '../domain/coverage.mjs';
import { fail } from '../domain/errors.mjs';
/** Longer than the app waits between sends, so a setup's last counters are in. */
export const SETTLE_MS = 3000;
const STORY_MAX = 300;
const markerOf = (body) => {
    const { story, phase = 'setup' } = (body ?? {});
    if (typeof story !== 'string' || story === '' || story.length > STORY_MAX)
        fail('fixture', 'a story marker names its story: { "story": …, "phase": "setup" | … }');
    return PHASES.includes(phase)
        ? { story: story, phase: phase }
        : fail('fixture', `a story marker's phase is setup, steps or end, not ${JSON.stringify(phase)}`);
};
/** Whether a session already sent during the steps of the story now running. */
const stillInSteps = (before, story) => before !== undefined && before.phase === 'steps' && before.story === story;
/** The session's record after one more post, in the story and phase now running. */
const recordAfter = (before, now, { post, files, seq }) => {
    const story = now === null ? null : now.story;
    const steps = (now !== null && now.phase !== 'setup') || stillInSteps(before, story);
    return {
        session: post.session,
        story,
        phase: steps ? 'steps' : 'setup',
        seq: before === undefined ? seq : before.seq,
        files,
        start: before?.story === story ? before.start : null,
    };
};
/** The maps the service has, by hash: it keeps each the first time the app sends it. */
const mapKeeper = (store) => {
    const known = new Set();
    return {
        keep: async (post) => {
            for (const { hash, maps } of post.files)
                if (maps !== null && !known.has(hash)) {
                    await store.saveMaps(hash, maps);
                    known.add(hash);
                }
        },
        has: (hash) => known.has(hash),
    };
};
/** Every session's record, kept as it changes; and the moment a story's steps begin. */
const sessionBook = (store, wait) => {
    const records = new Map();
    let posted = Promise.withResolvers();
    /** Settles once the app sent what it ran, or had nothing to send. */
    const settle = () => Promise.race([posted.promise, wait(SETTLE_MS)]);
    return {
        record: async (sent, now) => {
            const before = records.get(sent.post.session);
            const record = recordAfter(before, now, { ...sent, seq: records.size });
            records.set(record.session, record);
            await store.saveSession(record);
            posted.resolve();
            posted = Promise.withResolvers();
        },
        settle,
        /** Once the app sent what setup ran, keeps the story's sessions' counters as their start. */
        startSteps: async (story) => {
            await settle();
            for (const record of records.values())
                if (record.story === story && record.start === null) {
                    const started = { ...record, start: record.files };
                    records.set(record.session, started);
                    await store.saveSession(started);
                }
        },
    };
};
/** Starts collecting afresh: what an earlier run left is cleared first. */
export const startCoverageCollector = async (store, logger, wait) => {
    await store.clear();
    const maps = mapKeeper(store);
    const sessions = sessionBook(store, wait);
    let marker = null;
    return {
        story: async (body) => {
            const next = markerOf(body);
            if (next.phase === 'steps')
                await sessions.startSteps(next.story);
            if (next.phase === 'end')
                await sessions.settle();
            marker = next;
            logger.info(`coverage: story ${next.story} (${next.phase})`);
            return next;
        },
        coverage: async (body) => {
            const post = parseCoveragePost(body);
            await maps.keep(post);
            const counted = post.files.filter(({ hash }) => maps.has(hash));
            const files = Object.fromEntries(counted.map(({ hash, counters }) => [hash, counters]));
            await sessions.record({ post, files }, marker);
            return { need: post.files.filter(({ hash }) => !maps.has(hash)).map(({ hash }) => hash) };
        },
    };
};
