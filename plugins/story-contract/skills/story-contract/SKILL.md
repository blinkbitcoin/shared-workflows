---
name: story-contract
description: Author, simplify, and canonically express executable user stories using @blinkbitcoin/story-contract so they deterministically compile into Maestro E2E flows. Use whenever writing new user stories, simplifying freeform Gherkin expressions, adding deterministic step matchers, expanding app-map routes, or debugging red story flows in any consumer app.
---

# Story Contract — Executable User Story Authoring Skill

Every user story in a consumer app using `@blinkbitcoin/story-contract` is an **executable contract** that compiles deterministically into a Maestro YAML flow. Freeform prose fails compilation (`pending`); canonical, deterministic expressions compile cleanly and execute reliably.

---

## 1. Core Principles

### Real-API-First Hierarchy (No Fake-Success Tests)
1. **Real local backend + real app flows (default):** Prefer real backend fixtures and real UI interactions so tests exercise production logic end-to-end.
2. **Real backend fault injection / outage switches:** For offline, outage, or error states, use real network/API fault switches when available.
3. **Plain-English domain preconditions (`scenarioPreconditions`) — last resort for unreachable/edge states:**
   - Never write raw internal keys (e.g. `Given dev scenario "..." is active`) in `.feature` files.
   - Express every precondition in plain English (`Given <domain state>`) and map phrase → key in the app's declarative precondition table via `scenarioPreconditions(...)` from `@blinkbitcoin/story-contract/dsl`.

### Deterministic Step Authoring Rules
1. **Check existing matchers first:** Inspect `@blinkbitcoin/story-contract/steps` (`standardSteps()`) and the app's `user-stories/adapter/steps/` + `app-map.json` before inventing new wording.
2. **Keep `.feature` steps atomic:** One visible action or assertion per line (`When I tap "Send"`, `Then I see "Amount"`).
3. **Static UI labels vs. dynamic runtime text:**
   - Static labels from the app's i18n catalog use `text(...)` (`I see "Send"`, `I tap "Continue"`). They are verified against the app's string catalog at compile time so UI renames fail fast.
   - Runtime/fixture data (usernames, amounts, addresses, IDs) use `dynamicText(...)` or `dynamicTextMatches(...)` (`I see text "alice"`, `I see text containing "EUR"`).
4. **Prove the screen before asserting absence:** Always assert a positive landmark on the destination screen before `Then I do not see "..."`.
5. **Never lower coverage:** Every consumer step module and fixture handler must keep 100% line/branch/function coverage.

---

## 2. Standard App-Agnostic Matchers (`@blinkbitcoin/story-contract/steps`)

Consumer apps can import `standardSteps()` (or subsets: `standardInteractionSteps()`, `standardNavigationSteps()`, `standardLifecycleSteps()`, `standardAssertionSteps()`) from `@blinkbitcoin/story-contract/steps`:

- **Interaction:** `I tap/press/choose {string}`, `I tap {string} and {string}`, `I tap text containing {string}`, `I tap the {string} icon/input/button/action button`, `I type/enter {string}`, `I type {string} and tap/press {string}`, `I type {string} in the {string} field`, `I tick {string} and press {string}`, `I scroll to / scroll up to / scroll to and tap / expand {string}`, `I swipe {word}` / `on {string}`, `I pull to refresh` / `pull the list down`, `I hide the keyboard`, `I press back`, `I wait {int} seconds`, `I open the deep link {string}`.
- **Navigation (`app-map.json`):** `Given I am on {string}`, `I open the {string} screen`, `I open {string}`, `they/the user open(s) {string}` / `the {string} tab`, `I open {string} and tap {string}`.
- **Lifecycle & Network:** `I open the app`, `I restart the app`, `I background and return to the app`, `Given no connection`, `I go offline` / `go back online`, `the connection drops` / `returns`.
- **Assertions:** `I see text starting with / containing {string}`, `I see the {string} icon`, `I do not see {string}` / `text {string}` / `text starting with {string}`, `there is no {string}` (`row`/`button`/`group`), `{string} is enabled`, `the {string} button is enabled/disabled`, `{string} is below {string}`, `the top row shows {string} and the bottom row shows {string}`, `the {string} screen opens with the {string}, {string} and {string} switches`.

---

## 3. Adding App-Specific Matchers & Preconditions

1. **Plain-English preconditions:** Add `"<plain-English phrase>": "<internal-key>"` to the app's `scenarioPreconditions(...)` map.
2. **Domain matchers:** Add to the app's `user-stories/adapter/steps/` using `@blinkbitcoin/story-contract/dsl` (`Given`, `When`, `Then`, `step`, `tap`, `expectVisible`, `runFixture`, etc.) and unit-test with `stepTester` from `@blinkbitcoin/story-contract/testing`.
3. **Compile & verify:**
   ```bash
   pnpm stories:compile && make check-stories
   ```
