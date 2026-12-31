import { configRecord } from './config.mjs';
const FORMAT = 1;
/** Each file or text is written once and the stories name it by its place: they share most. */
const shared = (lists) => {
    const all = [...new Set(Object.values(lists).flat())].toSorted();
    const at = new Map(all.map((one, index) => [one, index]));
    const places = Object.entries(lists).map(([name, own]) => [name, own.map((one) => at.get(one))]);
    return { all, places: Object.fromEntries(places) };
};
export const recordJson = ({ commit, run, texts }) => {
    const [files, named] = [shared(run), shared(texts)];
    return `${JSON.stringify({
        formatVersion: FORMAT,
        commit,
        files: files.all,
        stories: files.places,
        texts: named.all,
        lookedFor: named.places,
    })}\n`;
};
const listOf = (value) => (Array.isArray(value) ? value : []);
const unshared = (all, places) => {
    const names = listOf(all).map(String);
    return Object.fromEntries(Object.entries(places).map(([name, own]) => [
        name,
        listOf(own).map((index) => names[Number(index)] ?? ''),
    ]));
};
/** The record, or null when the text is none this version writes: then nothing is known. */
export const parseRecord = (raw) => {
    try {
        const fields = configRecord(JSON.parse(raw), 'the record');
        const { formatVersion, commit } = fields;
        // Handed to git as it is, so nothing but a commit's own name will do.
        if (formatVersion !== FORMAT || !/^[0-9a-f]{40,64}$/.test(String(commit)))
            return null;
        return {
            commit: String(commit),
            run: unshared(fields.files, configRecord(fields.stories, 'its stories')),
            texts: unshared(fields.texts, configRecord(fields.lookedFor, 'its texts')),
        };
    }
    catch {
        return null;
    }
};
