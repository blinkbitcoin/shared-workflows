const define = (keyword) => (expression, build, options = {}) => ({
    expression,
    keyword,
    build: build,
    requires: options.requires ?? [],
    fixtures: options.fixtures ?? [],
    priority: options.priority ?? 0,
    source: '',
});
/** A step of any keyword: `step('I tap {string}', (label) => [tap(text(label))])`. */
export const step = define(null);
/**
 * Steps only one keyword matches (with the `And`/`But` after it). Capitalised as in
 * cucumber-js; a module exporting `then` would make itself awaitable.
 */
export const Given = define('Given');
export const When = define('When');
export const Then = define('Then');
export const fixture = (name, params = {}) => ({
    name,
    params,
});
/**
 * Turns a plain-English precondition table (`phrase -> key`) into `Given` step definitions.
 * Keeps domain wording in `.feature` files while hiding internal scenario or fixture keys.
 */
export const scenarioPreconditions = (scenarios, build, options = {}) => Object.entries(scenarios).map(([phrase, key]) => Given(phrase, (context) => build(key, context), options));
