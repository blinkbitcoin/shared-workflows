# 0030. The oxlint preset requires an accessible name on every control, input and image

- **Status:** Accepted
- **Date:** 2026-12-11

## Context

A screen reader reads out an element's accessible name, and an E2E flow
(Maestro) finds an element by its visible text or accessibility label when it
does not go by test ID. A `Pressable` that wraps only an icon has neither, and
nothing in the lint path said so: Biome's `a11y` rules are written for the
DOM's elements (`<img>`, `<button>`) and do not know React Native's
components, and the template's ESLint configuration had no accessibility rule
for oxlint to carry.

blink-mobile wrote a rule of its own, `a11y/accessible-name`, as an oxlint
JavaScript plugin, kept generic on purpose (its components and props are
options, React Native's the defaults), and took its app code to zero findings
with it. Every app of the family has the same controls and the same need.

[ADR 0026](0026-oxlint-for-react-and-expo-rules.md) had the preset carry
exactly the rules the template's ESLint configuration enabled, and nothing
else, so that Biome kept everything it owned. This rule is in neither tool.

## Decision

The rule moves to `@blinkbitcoin/app-tooling` as `presets/oxlint-a11y.mjs`,
and `createOxlintConfig` turns it on as an error for both stacks. It is the
one rule the preset carries that ESLint did not enable; the preset's test
names it apart from the ESLint list, so the 0026 split stays checked for
every other rule.

- **Loaded by path.** The preset names the plugin by its absolute path in the
  installed package, not by a package name: oxlint resolves a bare name from
  the app's configuration file, and the app does not install app-tooling's
  files under a name of their own. `eslint-plugin-expo` stays a name, since it
  is a peer the app installs.
- **The app's components through an option.** `createOxlintConfig({ a11y })`
  takes the rule's lists; each one is added to the default, so an app names
  only its own components. The two patterns (`imageModules`, `ignore`) replace
  theirs. An app that needs a default list replaced sets the rule in `rules`,
  which wins over the preset's setting. Options set there reach the rule
  without `createOxlintConfig`'s checks, so the rule carries a full JSON schema
  of its options (`additionalProperties: false`), and oxlint stops on a wrong
  one rather than the rule reading it.
- **An escape hatch.** `a11y: false` leaves the plugin and the rule out. The
  gradual path is the existing `overrides`, turning the rule off for a list of
  files that only shrinks. With `a11y: false`, a `rules` or `overrides` entry
  that still names the rule throws a `TypeError` naming it, since oxlint would
  otherwise stop on every file with no plugin to find the rule in.
- **Tested under the real oxlint.** The rule's suite runs through oxlint's
  `RuleTester` in process, against the oxlint `versions.json` pins for
  `make test-app-tooling` (`npm:oxlint`, held equal to the pin apps install), and
  holds the plugin at 100% like every module here. One case runs the oxlint CLI
  on the preset's configuration in a directory with no `node_modules`, which
  is the proof the plugin loads from the package's path.

## Consequences

- A breaking change for an app with unnamed controls: its lint gate fails on
  the upgrade until it names them, marks them decorative, lists the files in
  an override, or sets `a11y: false`. The consumer guide's "Accessible names"
  section is the migration note.
- `make test-app-tooling` needs oxlint on `PATH`, from `.mise.toml`, as it needs
  `tsc` and `biome`; the test fails, rather than skipping, without it.
- The rule reads JSX only. A name built in a helper the rule cannot see (a
  component that names itself in its own file) is declared once in
  `namedComponents`, and the rule checks that component where it is written.
- Like Expo's rules, it runs on oxlint's JavaScript plugin support, which is
  still in alpha; an oxlint bump is reviewed, not a background update.

## Files

- `packages/app-tooling/src/presets/oxlint-a11y.mts`: the plugin, its defaults,
  messages and types.
- `packages/app-tooling/src/presets/oxlint.mts`: `A11Y_PLUGIN`, `A11Y_RULE`,
  `A11Y_DEFAULT_OPTIONS` and the `a11y` option.
- `packages/app-tooling/test/unit/oxlint-a11y.test.mts`: the rule's cases under
  `RuleTester`, and the preset run by the oxlint CLI.
- `packages/app-tooling/test/unit/oxlint.test.mts`: the rule in both stacks, the option,
  the escape hatch and its errors.
- `packages/app-tooling/versions.json`: the `npm:oxlint` pin for the tests.
- `docs/consumer-guide.md`, "Accessible names": what the rule checks, the
  options, decorative elements and adopting it.
