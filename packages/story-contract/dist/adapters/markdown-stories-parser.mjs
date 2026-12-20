import { fail } from '../domain/errors.mjs';
import { namedGroups, slugify, toText, trimBlankLines } from '../domain/text.mjs';
const TITLE = /^# (.+)$/;
const GROUP = /^## Feature: (.+)$/;
const STORY = /^## (?<area>[a-z][a-z0-9]*)-(?<number>\d+): (?<title>.+)$/;
const METADATA = /^_(?<key>[A-Za-z][A-Za-z ]*?)(?::\s*(?<value>.+?))?_$/;
const FENCE = /^```/;
const GHERKIN_OPEN = /^```gherkin\s*$/;
const FENCE_CLOSE = /^```\s*$/;
/** Splits the file at `## ` headings outside fences; the lines before the first one lead. */
const splitSections = (lines) => {
    const lead = [];
    const sections = [];
    let fenced = false;
    lines.forEach((line, index) => {
        const startsSection = !fenced && line.startsWith('## ');
        fenced = FENCE.test(line) ? !fenced : fenced;
        if (startsSection)
            sections.push({ heading: line, line: index + 1, body: [] });
        else
            (sections.at(-1)?.body ?? lead).push(line);
    });
    return { lead, sections };
};
const areaTitle = (lead, file) => {
    const title = lead.map((line) => TITLE.exec(line)?.[1]).find((match) => match !== undefined);
    return title ?? fail('missing-title', `${file}: no "# Title" line before the first section`);
};
const gherkinBounds = (body, at) => {
    const opens = body.flatMap((line, index) => (GHERKIN_OPEN.test(line) ? [index] : []));
    const [open] = opens;
    if (open === undefined)
        return fail('missing-gherkin', `${at}: no gherkin block`);
    if (opens.length > 1)
        return fail('multiple-gherkin', `${at}: more than one gherkin block`);
    const close = body.findIndex((line, index) => index > open && FENCE_CLOSE.test(line));
    if (close === -1)
        return fail('unclosed-gherkin', `${at}: the gherkin block is never closed`);
    if (trimBlankLines(body.slice(close + 1)).length > 0) {
        return fail('trailing-content', `${at}: text after the gherkin block`);
    }
    return { open, close };
};
const metadataEntry = (line) => {
    const groups = METADATA.exec(line)?.groups;
    return groups?.key ? [[slugify(groups.key), groups.value ?? true]] : [];
};
/** Splits the leading metadata lines from the prose under them. */
const readMetadata = (lines) => {
    const content = trimBlankLines(lines);
    const end = content.findIndex((line) => line.trim() !== '' && !METADATA.test(line));
    const head = end === -1 ? content : content.slice(0, end);
    return {
        metadata: Object.fromEntries(head.flatMap(metadataEntry)),
        prose: trimBlankLines(content.slice(head.length)),
    };
};
const toStory = (place, section, heading) => {
    const at = `${place.file}:${section.line}`;
    const id = `${heading.area}-${heading.number}`;
    if (heading.area !== place.area) {
        fail('area-mismatch', `${at}: ${id} does not belong to the ${place.area} area`);
    }
    const { open, close } = gherkinBounds(section.body, at);
    return {
        id,
        area: place.area,
        title: heading.title,
        group: place.group,
        ...readMetadata(section.body.slice(0, open)),
        gherkin: section.body.slice(open + 1, close),
        origin: { file: place.file, line: section.line },
    };
};
const collect = ({ place, stories }, section) => {
    const group = GROUP.exec(section.heading)?.[1];
    if (group !== undefined) {
        return { place: { ...place, group: { name: group, slug: slugify(group) } }, stories };
    }
    const heading = namedGroups(STORY, section.heading);
    if (heading === null) {
        return fail('unknown-heading', `${place.file}:${section.line}: "${section.heading}" is neither a story nor a group`);
    }
    return { place, stories: [...stories, toStory(place, section, heading)] };
};
export const parseArea = (file) => {
    const place = { area: file.name.replace(/\.md$/, ''), file: file.name, group: null };
    const { lead, sections } = splitSections(toText(file.bytes).split('\n'));
    const title = areaTitle(lead, file.name);
    const { stories } = sections.reduce(collect, { place, stories: [] });
    if (stories.length === 0)
        fail('no-stories', `${file.name}: no stories`);
    return { area: place.area, title, stories };
};
export const markdownStoriesParser = () => ({ parse: parseArea });
