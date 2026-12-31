import { createRequire } from 'node:module';
import { transformSync } from '@babel/core';
import { loadingOf } from './babel-loading.mjs';
/* What kind of change a file had, by its code: no story can see its types and comments. */
const TYPESCRIPT = createRequire(import.meta.url).resolve('@babel/preset-typescript');
const CODE = /\.[cm]?[jt]sx?$/;
/** A comment that says what a file's elements are made with: not seen in the code below. */
const PRAGMA = /@jsx/;
/** The code that runs, without its types, comments and layout. */
const running = (path, source) => transformSync(source, {
    filename: path,
    babelrc: false,
    configFile: false,
    comments: false,
    compact: true,
    presets: [[TYPESCRIPT, { allExtensions: true, isTSX: path.endsWith('x') }]],
})?.code;
export const babelChangeReader = {
    read: ({ path, before, after }) => {
        if (!CODE.test(path) || PRAGMA.test(before) || PRAGMA.test(after))
            return 'code';
        try {
            const [was, is] = [running(path, before), running(path, after)];
            if (was === is)
                return 'nothing';
            return loadingOf(was) === loadingOf(is) ? 'functions' : 'code';
        }
        catch {
            // A file that cannot be read as what its name says is one nothing is known of.
            return 'code';
        }
    },
};
