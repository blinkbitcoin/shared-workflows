import { toBytes, toText } from '../domain/text.mjs';
/*
 * Where the fixture service keeps what the app sends, under the consumer's raw coverage
 * directory: each file's maps by their hash (`maps/<hash>.json`) and each session's record
 * (`sessions/<session>.json`). Hashes and session ids are tokens, checked before they get here.
 */
const MAP = /^maps\/([\w-]+)\.json$/;
const SESSION = /^sessions\/[\w-]+\.json$/;
export const coverageStore = (fs, directory) => {
    const readJson = async (file) => 
    // Each was just listed, so each is there to read.
    JSON.parse(toText((await fs.read(`${directory}/${file}`))));
    const writeJson = (file, value) => fs.write(`${directory}/${file}`, toBytes(JSON.stringify(value)));
    return {
        /** Deletes everything kept: a run collects afresh. */
        clear: async () => {
            for (const file of await fs.list(directory))
                await fs.remove(`${directory}/${file}`);
        },
        saveMaps: (hash, maps) => writeJson(`maps/${hash}.json`, maps),
        saveSession: (record) => writeJson(`sessions/${record.session}.json`, record),
        /** Every file's maps by hash, and every session, as the service wrote them. */
        load: async () => {
            const files = await fs.list(directory);
            const maps = new Map();
            for (const file of files) {
                const hash = MAP.exec(file)?.[1];
                if (hash !== undefined)
                    maps.set(hash, (await readJson(file)));
            }
            const sessions = await Promise.all(files.filter((file) => SESSION.test(file)).map(readJson));
            return { maps, sessions: sessions };
        },
    };
};
