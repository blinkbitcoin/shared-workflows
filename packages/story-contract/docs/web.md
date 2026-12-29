# Stories in a browser

`story-contract run --web` plays the ready stories in a browser instead of on a device. The
app is the consumer's own, drawn by react-native-web from a web build this package makes and
serves ([web-app.md](web-app.md)). The plans are the ones the Maestro flows are compiled from, and each step means what
it means on a phone, so a story is written once and runs in both.

It is for quick answers: a story takes seconds, many play at once, and no emulator is needed.
It is not the last word on a release. What the phone itself draws or does (the map, the
camera, NFC, biometrics, the system's own windows) is either played by the web
build or left out by name, and never counts as green.

```sh
pnpm add --save-dev playwright-core   # an optional peer: only --web needs it
story-contract fixtures --config user-stories/story-contract.config.mts &
story-contract run --web --config user-stories/story-contract.config.mts --area send
```

The browser is Google Chrome as installed on the computer, unless `browser` says otherwise.

## Config

```ts
contract: {
  web: {
    url: 'http://localhost:8083', // required: where the consumer serves the web build
    screen: {
      width: 390, height: 844, scale: 2, // default
      safeArea: { top: 47, bottom: 24 }, // default 0 and 0: the status bar, the gesture bar
    },
    browser: 'chrome', // default; as Playwright's `channel` names it
    workers: 4, // default: how many stories play at once
    // optional: fixtures that take the one there is of something from whoever has it
    exclusive: [{ fixture: 'account', param: 'username', unless: { kind: 'guest' } }],
    // optional: stories, or variants, a browser cannot show, each with why
    notDrawn: { 'map-001': 'the map is drawn by the phone' },
  },
}
```

- **`exclusive`**: two stories that both need the username `satoshi` cannot run side by side.
  A story whose fixture has the parameter, and none of the `unless` values, waits until the
  others are done, and then runs on its own.
- **`notDrawn`**: a story id covers all its variants; a variant's own name covers that one.
  Each is listed with its reason on every run.

The fixture service's address is `STORY_FIXTURES_URL`, or `http://127.0.0.1:4010`.

## What a run does

- **A new phone per story.** Each story gets a browser context of its own with the phone's
  size, touch and safe areas, and nothing stored. It is closed when the story ends.
- **Nothing outside.** The page can reach the host of `url` and no other. Every other request
  is refused as if there were no network, and listed in the story's log and the run's report.
  The browser itself knows no other host's address, so a redirect leads nowhere either.
- **A finger.** Taps and swipes are touch events with a person's timing. A swipe covers the
  same part of the screen as Maestro's, and carries its own event times, so a busy computer
  does not slow it down.
- **Patience.** Before a tap, a scroll or a check that something is absent, the screen must
  be still, with no request unanswered and no `progressbar` on screen (5 seconds at most). A
  text gets 15 seconds to show; the first one after the app opens gets 60. Typing waits for a
  still screen too, so what a tap set off is done before the first key.
- **An empty screen proves nothing.** A check that something is absent fails when nothing at
  all is on screen, as after a crash.
- **Messages.** A target that only a message (`role="alert"`) covers gets 6 seconds for the
  message to go, rather than the tap landing on another element that reads the same.
- **Scrolling to something** stops where Maestro's `centerElement` does: in the upper 70% of
  the screen on the way down, and in the lower 70% on the way up.
- **Fixture flows.** After a fixture its `fixtureFlows` file runs: the same Maestro YAML a
  phone runs, read by a small interpreter. A command, condition, selector or field it does not
  know fails the story by name, and so does an `id` that is a pattern, but for `.*inputmethod.*`:
  Android's keyboard, which is open while a field has the focus. `run-fixture.js` is the one script
  it can run.
- **No launch offline.** The app's page comes over the network, so a story that opens the app
  after it went offline fails by name.

A story reads the screen as Maestro does: the whole text, label or hint must match, in its
own case first. Only what is on screen and not covered counts. When a window
(`role="dialog"` with `aria-modal`) is open, only the window counts. A link inside a sentence
(`role="link"`) counts by itself as well as with its sentence, as on Android.

## Results

- `<reports>/run-web.json`: the shape of `run.json`, with no flaky list, and two lists more:
  `notDrawn` (each variant left out, with its reason) and `refused` (each address the page was
  kept from).
- `<reports>/run-web-artifacts/<variant>/`: what a red story left, as `screen.png`,
  `screen.txt` (the texts on screen) and `console.log` (the page's console, and each address
  it was kept from). Every run first deletes the files of the last one; the folders stay, empty.
- `<reports>/web-shots/<variant>/NN.png`, with `--shots`: the screen after each group of
  checks, named by the step.

A red story fails the command, and is not run again. One the browser or the page's server failed
(it crashed, or refused a connection) is, once, and the run says which.

## What the web build must do

[web-app.md](web-app.md) makes one that does all of this. A consumer may make its own; the run
needs three things from it.

**`globalThis.storyPhone`** holds what a phone does and a page cannot. Each is a function; a
story that needs a missing one fails by name.

| Function             | Does                                                    |
| -------------------- | ------------------------------------------------------- |
| `back()`             | the Back key or gesture                                 |
| `openLink(url)`      | a deep link opened from outside the app                 |
| `background()`       | puts the app in the background                          |
| `foreground()`       | brings it back                                          |
| `setLocation(value)` | where the phone is, as Maestro's `setLocation` takes it |

Each may answer a promise, which the run waits for.

**`?link=`** in the page's address is the link the app was started with, which a phone hands an app
that was not running (React Native's `Linking.getInitialURL`). It is there when a flow stops the app
(`stopApp`) and then opens a link.

**`data-story-ignore`** marks what the build draws to stand for the phone itself, such as a
keyboard. No story reads it, and what is under it still counts as seen.

The rest follows from how react-native-web draws an app: `testID` becomes `data-testid`, and
accessibility labels, roles and states become their ARIA attributes.
