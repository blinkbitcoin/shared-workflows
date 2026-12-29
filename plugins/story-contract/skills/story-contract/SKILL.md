---
name: story-contract
description: Author, simplify, and canonically express executable user stories using @blinkbitcoin/story-contract so they deterministically compile into Maestro flows, Jest stories and web runs. Use whenever writing new user stories, simplifying freeform Gherkin expressions, adding deterministic step matchers, expanding app-map routes, or debugging red story flows in any consumer app.
---

# Story Contract — Executable User Story Authoring Skill

Every user story in a consumer app using `@blinkbitcoin/story-contract` is an **executable contract** that compiles deterministically into a Maestro YAML flow, and into a Jest test when the config has `contract.jest`. A step no definition matches leaves its scenario `pending`, with no flow; `compile` still succeeds unless run with `--strict`.

---

## 1. Core Principles

### Real-API-First Hierarchy (No Fake-Success Tests)
1. **Real local backend + real app flows (default):** Prefer real backend fixtures and real UI interactions so tests exercise production logic end-to-end.
2. **Real backend fault injection / outage switches:** For offline, outage, or error states, use real network/API fault switches when available.
3. **Plain-English domain preconditions (`scenarioPreconditions`) — last resort for unreachable/edge states:**
   - Never write raw internal keys (e.g. `Given dev scenario "..." is active`) in `.feature` files.
   - Express every precondition in plain English (`Given <domain state>`) and map phrase → key in the app's declarative precondition table via `scenarioPreconditions(...)` from `@blinkbitcoin/story-contract/dsl`.

### Deterministic Step Authoring Rules
1. **Check existing matchers first:** Inspect `@blinkbitcoin/story-contract/steps` (`standardSteps()`) and the app's step modules (`contract.steps`) and app map (`contract.appMap`) before inventing new wording.
2. **Keep `.feature` steps atomic:** One visible action or assertion per line (`When I tap "Send"`, `Then I see text containing "Amount"`).
3. **Static UI labels vs. dynamic runtime text:**
   - Stories go by what a person reads or a screen reader says: text and accessibility label first. `testId` is only for elements that read the same, and goes in a step module or an override, never in the story.
   - Static labels use `text(...)` / `a11y(...)` (`I tap "Continue"`); they are checked against the app's strings at compile time, so UI renames fail fast.
   - Runtime or fixture data (usernames, amounts, addresses) uses `dynamicText(...)` or `dynamicTextMatches(...)`, which are not checked (`I see text containing "EUR"`).
   - The standard steps have no plain `I see {string}`. An app that wants it defines it: `Then('I see {string}', (label) => [expectVisible(text(label))])`.
4. **Prove the screen before asserting absence:** Always assert a positive landmark on the destination screen before `Then I do not see "..."`.
5. **Never lower coverage:** Every consumer step module and fixture handler must keep 100% line/branch/function coverage.

---

## 2. Standard App-Agnostic Matchers (`@blinkbitcoin/story-contract/steps`)

Consumer apps can import `standardSteps()` (or subsets: `standardInteractionSteps()`, `standardNavigationSteps()`, `standardLifecycleSteps()`, `standardAssertionSteps()`) from `@blinkbitcoin/story-contract/steps`:

- **Interaction:** `I tap/press/choose {string}`, `they tap {string}`, `the user taps {string}`, `I tap {string} and {string}`, `I tap text containing {string}`, `I tap the {string} icon/input/button/action button`, `I type/enter {string}`, `I type {string} and tap/press {string}`, `I type {string} in the {string} field`, `I tick {string} and press {string}`, `I scroll to / scroll up to / scroll to and tap / expand {string}`, `I swipe {word}` / `on {string}`, `I pull to refresh` / `pull the list down`, `I hide the keyboard`, `I press back`, `I wait {int} seconds`, `I open the deep link {string}`.
- **Navigation (app map):** `Given I am on {string}`, `I open the {string} screen`, `I open {string}`, `they/the user open(s) {string}` / `the {string} tab`, `I open {string} and tap {string}`.
- **Lifecycle & Network:** `I open the app`, `I restart the app`, `I background and return to the app`, `Given no connection`, `I go offline` / `go back online`, `the connection drops` / `returns`, `the connection returns and the user taps {string}`.
- **Assertions:** `I see text starting with / containing {string}`, `I see the {string} icon`, `I do not see {string}` / `text {string}` / `text starting with {string}`, `there is no {string}` (`row`/`button`/`group`), `no {string} button is shown`, `the button reads {string} and is disabled`, `{string} is enabled`, `the {string} button is enabled/disabled`, `{string} is below {string}`, `the top row shows {string} and the bottom row shows {string}` (also `shows text {string}` for runtime text), `the {string} screen opens with the {string}, {string} and {string} switches`.

---

## 3. Adding App-Specific Matchers & Preconditions

1. **Plain-English preconditions:** Add `"<plain-English phrase>": "<internal-key>"` to the app's `scenarioPreconditions(...)` map.
2. **Domain matchers:** Add to the app's step modules (`contract.steps`) using `@blinkbitcoin/story-contract/dsl` (`Given`, `When`, `Then`, `step`, `tap`, `expectVisible`, `runFixture`, etc.) and unit-test with `stepTester` from `@blinkbitcoin/story-contract/testing`.
3. **Compile & verify** (`<config>` is the app's `story-contract.config.mts`):
   ```bash
   story-contract compile --config <config>
   story-contract report --config <config>                    # status.md, pending-steps.md
   story-contract compile --config <config> --strict --id <story id>   # fails while pending
   story-contract compile --config <config> --check           # fails on drift
   ```
   `--strict` fails only on `pending`: read `status.md` for `invalid`, `needs-review` and `blocked`.

---

## 4. Running and debugging red stories

`<reports>` is `contract.reports`.

- **On a device:** `story-contract run --config <config> [--id <story id>]`. Read `<reports>/run.json` for each variant's reason, and `<reports>/run-artifacts/<variant>/` for screenshots and Maestro's log.
- **In a browser:** `story-contract run --config <config> --web [--shots]`, which needs `contract.web`, `playwright-core` and the app served as a web build (`@blinkbitcoin/story-contract/web-app`). Read `<reports>/run-web.json` and `<reports>/run-web-artifacts/<variant>/` (`screen.png`, `screen.txt`, `console.log`).
- **In Jest:** with `contract.jest`, `compile` writes a test per plan, which the app's Jest runs on a virtual phone, set up with `storyJestConfig` (`@blinkbitcoin/story-contract/runtime/jest`), once as Android and once as iPhone. A failure names the step, the action and what the last tap pressed. Never edit a generated test or flow.

Correct the step, the story or the app; never loosen a check or the test phone so that a story passes.
