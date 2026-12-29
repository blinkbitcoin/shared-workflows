# 0026. oxlint runs the React and Expo rules, in place of ESLint

- **Status:** Accepted
- **Date:** 2026-11-30

## Context

The template's ADR 0002 split linting between two tools: Biome for formatting,
import order and generic lint, and ESLint for what Biome could not do, which
was React's hooks rules, the React Compiler's rules (eslint-plugin-react-hooks
7) and Expo's environment-variable rules (eslint-plugin-expo). ESLint stayed
for those alone, and it was the one JavaScript tool in a lint path otherwise
written in Rust: a second configuration language, a large dependency tree and
the slowest gate in the commit hook.

By the end of 2026 Biome still has none of the React Compiler's rules. oxlint
has ported them natively (22 rules), runs ESLint plugins it does not port
through its JavaScript plugin support (still in alpha), and its migration tool
translates an ESLint configuration rule for rule.

## Decision

The Expo preset `@blinkbitcoin/app-tooling/presets/oxlint` replaces
`expo/eslint`. It carries the rules the template's ESLint configuration
enabled, and nothing else, with oxlint's default `correctness` category
switched off, so Biome keeps everything it owned. The split between the two
tools is unchanged; only the tool on the React side is.

It was decided on an evaluation, not on release notes, with oxlint 1.95.0
against ESLint 9.39.5 and eslint-plugin-react-hooks 7.1.1:

- One deliberate violation per rule: the same findings for every rule, but one
  `react/display-name` case (an anonymous `export default memo(() => ...)`).
- blink-mobile's app code, 1,337 files: 263 of the 295 flagged lines the same
  (89%), in 3 s against ESLint's 22 s. The differences went both ways: ESLint
  flagged every read of an object that has a `ref` property (as Babel's React
  Compiler would), and took a parameter named `use` for React's `use()`;
  oxlint found two impure `new Date()` calls during render that ESLint missed,
  lacks one `exhaustive-deps` message, and reported one false use-before-init.
- The template: nothing found by either.

The consumer guide's oxlint section holds the detail.

## Consequences

- Eight of the 46 rules are not carried. `ESLINT_RULES_NOT_CARRIED` in the preset names
  each with its reason; the ones that matter (`import/no-unresolved`,
  `import/export`) are reported by `tsc` anyway, and `react-hooks/config` and
  `react-hooks/gating` check React Compiler options no app of the family sets.
- Expo's rules depend on oxlint's JavaScript plugin support, which is alpha,
  and the compiler port is new: an app pins `oxlint` and `eslint-plugin-expo`
  exactly, and a bump is a change to review, not a background update.
- An app that turns the React Compiler on in its build should keep ESLint's
  compiler rules beside oxlint, since only they make Babel's decisions.
- `eslint-disable` comments carry over, but one where oxlint reports a problem
  on a different line stops applying; `@oxlint/migrate
  --replace-eslint-comments` rewrites them.
- `check-ignored-directories` cannot ask oxlint whether a path is ignored, as
  it asks ESLint: it reads the configuration oxlint resolved and matches its
  ignore patterns itself.

## Files

- `packages/app-tooling/src/presets/oxlint.mts`: the preset, with `ESLINT_RULES_NOT_CARRIED`.
- `packages/app-tooling/test/unit/oxlint.test.mts` and
  `packages/app-tooling/test/fixtures/template/oxlint/`: the preset held to the
  rules ESLint enabled (`eslint-rules.txt`) and to the template's future file.
- `packages/app-tooling/presets/lefthook.yml`: the commit hook runs
  `oxlint --deny-warnings` over every staged JS/TS file, whatever its
  directory; the app's oxlint configuration decides what is in scope.
- `packages/app-tooling/src/bin/check-ignored-directories.mts` and
  `packages/app-tooling/contract.json` (`ignores-workflows.oxlint-configuration`):
  the `.workflows/` and `.claude/worktrees/` ignores, held for oxlint.
- `docs/consumer-guide.md`, "oxlint": what an app changes, and the evaluation.
