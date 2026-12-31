import { configRecord, configText } from './config.mjs';
import { fail } from './errors.mjs';
const listOf = (value, where, item) => {
    if (value === undefined)
        return [];
    return Array.isArray(value)
        ? value.map((each, index) => item(each, `${where}[${index}]`))
        : fail('config', `${where} must be a list`);
};
const recordOf = (value, where, item) => value === undefined
    ? {}
    : Object.fromEntries(Object.entries(configRecord(value, where)).map(([name, each]) => [
        name,
        item(each, `${where}.${name}`),
    ]));
const text = (value, where) => typeof value === 'string' && value !== ''
    ? value
    : fail('config', `${where} must be a non-empty string`);
const texts = (value, where) => recordOf(value, where, text);
/** An entry of a list, each of its fields a text. */
const entry = (...names) => (value, where) => {
    const fields = configRecord(value, where);
    return Object.fromEntries(names.map((name) => [name, text(fields[name], `${where}.${name}`)]));
};
const claim = (value, where) => ({
    ...entry('fixture', 'param')(value, where),
    unless: texts(configRecord(value, where).unless, `${where}.unless`),
});
const label = (value, where) => ({
    ...entry('why')(value, where),
    words: texts(configRecord(value, where).words, `${where}.words`),
});
const iphoneLists = (value) => {
    const where = 'contract.jest.iphone';
    const fields = value === undefined ? {} : configRecord(value, where);
    return {
        words: listOf(fields.words, `${where}.words`, entry('android', 'iphone')),
        labels: recordOf(fields.labels, `${where}.labels`, label),
        swipesBack: texts(fields.swipesBack, `${where}.swipesBack`),
        tapsBack: recordOf(fields.tapsBack, `${where}.tapsBack`, entry('why', 'button')),
        androidOnly: texts(fields.androidOnly, `${where}.androidOnly`),
    };
};
const commandOf = (value, where) => {
    const command = value === undefined ? ['pnpm', 'exec', 'jest'] : listOf(value, where, text);
    return command.length > 0 ? command : fail('config', `${where} must name a command`);
};
export const parseJestConfig = (value) => {
    if (value === undefined)
        return null;
    const where = 'contract.jest';
    const fields = configRecord(value, where);
    return {
        stories: configText(fields, 'stories'),
        story: configText(fields, 'story'),
        config: fields.config === undefined ? null : configText(fields, 'config'),
        command: commandOf(fields.command, `${where}.command`),
        ignore: listOf(fields.ignore, `${where}.ignore`, text),
        texts: listOf(fields.texts, `${where}.texts`, text),
        lists: {
            exclusive: listOf(fields.exclusive, `${where}.exclusive`, claim),
            releaseBuild: listOf(fields.releaseBuild, `${where}.releaseBuild`, text),
            hardware: recordOf(fields.hardware, `${where}.hardware`, texts),
            iphone: iphoneLists(fields.iphone),
        },
    };
};
/** The entries by story for a story that is gone: like any other, they never fail a compile. */
export const jestOrphans = (jest, stories) => {
    if (jest === null)
        return [];
    const { hardware, iphone } = jest.lists;
    const lists = [
        ['hardware', hardware],
        ['iphone.labels', iphone.labels],
        ['iphone.swipesBack', iphone.swipesBack],
        ['iphone.tapsBack', iphone.tapsBack],
        ['iphone.androidOnly', iphone.androidOnly],
    ];
    return lists.flatMap(([name, list]) => Object.keys(list)
        .filter((story) => !stories.has(story))
        .map((story) => ({ entry: `contract.jest.${name}'s ${story}` })));
};
