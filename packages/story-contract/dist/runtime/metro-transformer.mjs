import { createRequire } from 'node:module';
import path from 'node:path';
import { fail } from '../domain/errors.mjs';
import { scopeMatcher } from '../domain/glob.mjs';
import { SETTINGS_ENV } from './metro.mjs';
/** What the coverage module says in place of the URL. */
export const URL_PLACEHOLDER = "'__STORY_COVERAGE_URL__'";
const istanbulOptions = (root, file) => ({
    cwd: root,
    include: ['**'],
    exclude: [],
    excludeNodeModules: false,
    extension: [path.extname(file)],
    coverageGlobalScope: 'globalThis',
    coverageGlobalScopeFunc: false,
    useInlineSourceMaps: false,
});
/** The source as the consumer's transformer gets it: the URL written in, the require added. */
const sourceOf = (settings, file, src) => {
    if (file === settings.entry)
        return src.replace(URL_PLACEHOLDER, JSON.stringify(settings.url));
    return file === settings.main ? `require(${JSON.stringify(settings.entry)});\n${src}` : src;
};
export const coverageTransformer = (settings, tools) => {
    const inScope = scopeMatcher(settings);
    const counts = (file) => {
        const relative = path.relative(settings.root, file).split(path.sep).join('/');
        return !relative.startsWith('../') && inScope(relative);
    };
    const instrument = (result, file, src) => {
        const output = tools.babel.transformFromAstSync(result.ast, src, {
            filename: file,
            cwd: settings.root,
            babelrc: false,
            configFile: false,
            ast: true,
            code: false,
            cloneInputAst: false,
            plugins: [[tools.istanbul, istanbulOptions(settings.root, file)]],
        });
        return output?.ast === undefined ? result : { ...result, ast: output.ast };
    };
    return {
        transform: async (args) => {
            const file = path.resolve(args.options.projectRoot, args.filename);
            const src = sourceOf(settings, file, args.src);
            const result = await tools.upstream.transform({ ...args, src });
            return counts(file) && result.ast !== undefined ? instrument(result, file, src) : result;
        },
        getCacheKey: () => [tools.upstream.getCacheKey?.() ?? '', 'story-coverage', JSON.stringify(settings)].join('\n'),
    };
};
/** The settings `withStoryCoverage` put in the environment. */
export const settingsFrom = (value) => value === undefined
    ? fail('config', `${SETTINGS_ENV} is not set: use this transformer through withStoryCoverage`)
    : JSON.parse(value);
const require = createRequire(import.meta.url);
const settings = settingsFrom(process.env[SETTINGS_ENV]);
const transformer = coverageTransformer(settings, {
    upstream: require(settings.upstream),
    istanbul: require('babel-plugin-istanbul').default,
    babel: require('@babel/core'),
});
/** What Metro calls. */
export const { transform, getCacheKey } = transformer;
