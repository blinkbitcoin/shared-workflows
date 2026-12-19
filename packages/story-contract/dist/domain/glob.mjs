import { escapeRegex } from './text.mjs';
/*
 * File globs, the subset coverage scopes use, matched against POSIX paths relative to a
 * root: `**` any number of folders, `*` any name or part of one, `?` one character, and
 * `{a,b}` either alternative (not nested). Everything else is meant literally.
 */
const GLOB_TOKEN = /\*\*\/|\*\*|\*|\?|\{[^{}]*\}|[^*?{]+|\{/g;
const tokenPattern = (token) => {
    if (token === '**/')
        return '(?:[^/]+/)*';
    if (token === '**')
        return '.*';
    if (token === '*')
        return '[^/]*';
    if (token === '?')
        return '[^/]';
    if (token.length > 2 && token.startsWith('{'))
        return `(?:${token.slice(1, -1).split(',').map(escapeRegex).join('|')})`;
    return escapeRegex(token);
};
export const globToRegExp = (glob) => new RegExp(`^${(glob.match(GLOB_TOKEN) ?? []).map(tokenPattern).join('')}$`);
/** The folders before a glob's first wildcard: where to look for what it matches. */
export const globBase = (glob) => {
    const parts = glob.split('/');
    const wild = parts.findIndex((part) => /[*?{]/.test(part));
    return parts.slice(0, wild === -1 ? parts.length - 1 : wild).join('/');
};
/** Whether a path, relative to the scope's root, is one the scope counts. */
export const scopeMatcher = ({ include, exclude }) => {
    const included = include.map(globToRegExp);
    const excluded = exclude.map(globToRegExp);
    return (file) => included.some((glob) => glob.test(file)) && !excluded.some((glob) => glob.test(file));
};
