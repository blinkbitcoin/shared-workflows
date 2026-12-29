# Stories in Jest

Runs the user stories in the app's own Jest, with no emulator, simulator or phone. The app's
real JavaScript runs in Node and React keeps each screen as a tree of elements in memory: a
story reads that tree to see what is on screen, and calls an element's own handler to tap it.

|                      | Maestro flow       | Jest story                    |
| -------------------- | ------------------ | ----------------------------- |
| The app's JavaScript | real, on the phone | real, in Node                 |
| Native code          | real               | replaced by the virtual phone |
| The screen           | drawn              | a tree of elements            |
| The backend          | the local one      | the same local one            |

Both come from the same plan ([architecture](architecture.md)): `compile` writes a flow and a
Jest test from it. The flows that follow a fixture (`fixtureFlows`) are written once, as Maestro
flows, and run here as they are.

What it cannot prove: how a screen is laid out, the keyboard, native code, the real build. Keep
a small set of stories on a phone for that. **The virtual phone is never made to give more than
a real phone does so that a story passes**: the step is corrected, or the story is skipped with
its reason.

## Setting it up

1. The app has these, and `babel-jest` with the app's Babel configuration:

   | Package                         | Version       |
   | ------------------------------- | ------------- |
   | `jest`                          | 30 or later   |
   | `react`                         | 19 or later   |
   | `react-native`                  | 0.88 or later |
   | `@testing-library/react-native` | 14 or later   |

   They are this package's optional peers, of any version: an app that runs its stories as
   Maestro flows alone installs it with whatever it has. `storyJestConfig` (step 4) checks the
   versions the app really has, and fails naming each that is missing or too old.

2. Say where the tests go, in the `contract` section of the config ([cli](cli.md)); paths are
   relative to the config module, and `stories` is the compiler's alone:

   ```ts
   jest: {
     stories: 'jest/stories',
     story: 'jest/story.ts', // the app's module below
   },
   ```

3. Give the app to the stories. Every generated test imports `story` from this module:

   ```ts
   import path from 'node:path';
   import { type AppUnderTest, storiesOf } from '@blinkbitcoin/story-contract/jest';
   import fixtureFlows from './stories/fixture-flows.json';

   const stories = path.join(__dirname, 'stories');
   const app: AppUnderTest = {
     load: () => jest.requireActual('../../app/app').App, // anew: each start is a new runtime
     backButton: { pattern: 'Go back' }, // the way back on a phone without a back key
     fixturesUrl: 'http://127.0.0.1:8084', // `story-contract fixtures`
     fixtureFlows: Object.fromEntries(
       Object.entries(fixtureFlows).map(([name, flow]) => [name, path.resolve(stories, flow)]),
     ),
     unreachable: [], // outside hosts the app asks and does without
     reachable: [], // outside hosts it may reach
     standIns: {}, // outside addresses a local server answers for
     servers: {}, // outside servers the test plays itself
     absentOnBackend: [], // GraphQL fields the backend under test does not have
     remoteConfig: {}, // what the Firebase console sets
     debugOnly: () => null, // what a link asks for that only a debug build does
   };
   export const story = storiesOf({ app });
   ```

   Each field is described on its type (`AppUnderTest`).

4. Make the Jest configuration from the one the app's own tests have:

   ```ts
   import { storyJestConfig } from '@blinkbitcoin/story-contract/runtime/jest';
   import base from '../jest.config.ts';

   export default storyJestConfig(base, {
     rootDir: '/absolute/path/of/the/app',
     stories: 'user-stories/jest/stories',
     setupFiles: ['/absolute/path/of/setup.ts'], // optional: the app's own stand-ins
     alsoTransform: ['some-modern-package'], // optional: packages Babel must compile
   });
   ```

   What the app's configuration says of a whole run (`maxWorkers`, `bail`, `reporters`, the
   coverage) and how it finds its own tests (`testMatch`, `testRegex`) is left out: say the
   first on the command line. Leave the stories directory out of the app's own tests (`testPathIgnorePatterns`).

5. Compile, start the backend and the fixture service, and run. Every story runs twice, as
   Android and as iPhone, the two projects of the configuration:

   ```sh
   story-contract compile --config story-contract.config.mts
   jest -c user-stories/jest/jest.config.ts --selectProjects android --testPathIgnorePatterns '\.serial\.story' /node_modules/
   jest -c user-stories/jest/jest.config.ts --selectProjects android --runInBand -- '\.serial\.story'
   ```

   Never two runs against one backend at once. `compile --check` fails on a test that is
   missing, out of date or left over, as it does for the flows.

## What `compile` writes

`<stories>/<namespace>/<area>/<id>--<slug>.story.spec.tsx`, one per plan (no namespace folder
for an app without them), and `fixture-flows.json`: the flow that follows each fixture, relative
to the stories directory. The plans are the ones the flows come from, compiled for one
`platform`. The rest of the `contract.jest` section says what a test needs to know besides, and
every list is optional:

| Field                | What it does                                                                                                                                                                         |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `hardware`           | by story id, the parameters of the app's own `hardware` fixture: what the story holds in its hands. A story that needs a physical phone and is not here is skipped, with why         |
| `releaseBuild`       | requirements a release build answers. A story that needs one runs with a release build installed, also when `available` does not list it                                             |
| `exclusive`          | fixture parameters that claim what one story at a time can hold (`{ fixture, param, unless? }`): those tests are named `.serial.story.spec.tsx`, to run one at a time after the rest |
| `iphone.words`       | what the app calls a thing on either phone (`{ android, iphone }`)                                                                                                                   |
| `iphone.labels`      | by story id, texts an iPhone gives as the label of the element they are in (`{ why, words }`); each is a text of one of its scenarios                                                |
| `iphone.swipesBack`  | by story id, why its step back is the swipe from the edge of an iPhone                                                                                                               |
| `iphone.tapsBack`    | by story id, why its step back is a button there, and what the button says (`{ why, button }`)                                                                                       |
| `iphone.androidOnly` | by story id, why it is about what only Android has: skipped as an iPhone                                                                                                             |

`hardware` goes to the scenarios of a story that need a physical phone. Those run whatever else
they need, a backend the setup lacks included: the app's fixture is what plays it, so leave the
story out when it does not. A label must be a text of at least one scenario of its story.

An entry for a story that is gone is listed with the other reviewed entries for no scenario, and
warned about ([namespaces](namespaces.md#stale-and-orphaned-reviewed-entries)).

A plan that requires `platform:ios` or `platform:android` runs as that phone only. A plan that
needs a backend or credentials the setup does not have is a skipped test that says which, as
`run` leaves its flow out.

## The virtual phone

One state (storage, keychain, permissions, links, network, files, dialogs) that every native
library's stand-in reads and writes, and that outlives a restart of the app: each start loads
every module anew, as a new JavaScript runtime does. A member of a stand-in that is not
simulated throws by name, so a story never passes on a guess.

- **Libraries.** `src/jest/phone/libraries.ts` lists the native libraries it stands in for; one
  the app does not have installed is left out. The app's own go in its setup file: `jest.mock`
  for a library, `addNativeModules(() => ({ … }))` for a native module reached by name.
  `phone()` is the state, `strict(name, members)` makes a stand-in whose other members throw,
  and `never()` is the answer a stopped app never gets.
- **A release build** is the same JavaScript with `__DEV__` off, which is what gates developer
  screens and test links in a store bundle. Opening a link only a debug build understands
  (`debugOnly`) fails the step there, saying what it was for.
- **Over the app.** An alert, a share sheet, a permission question and the in-app browser are
  the system's: while one is up it is all a story sees, and a tap on its button answers it.
- **The network is sealed.** The app reaches this computer, and the hosts it is given. A request
  to any other host fails the story, naming the host. `STORY_NETWORK_LOG=<file>` keeps every
  address asked for and where the request went.
- **A backend without a field the app asks for** may refuse the whole request. With the field in
  `absentOnBackend` the phone answers that request as a GraphQL server does that lacks the field.

## Breaking the network

A story that needs the server down, or one request failing or never answered, breaks it on the
network and not with code in the app. A fault is a name and a rule: which requests, by GraphQL
operation name, and whether they are refused, held without an answer, or answered by the test.

```ts
import { networkFaults, proxyNetwork, startProxy } from '@blinkbitcoin/story-contract/network';

const faults = networkFaults({ 'server-down': { effect: 'refuse' } });
```

One set of rules takes effect in two places. In Jest it is the phone's own network
(`breakNetwork`, `networkQuiet`), as a `localFixtures` entry. For an app on an emulator it is
the story proxy (`startProxy(port, backend)`) in front of the backend, through `proxyNetwork`,
as a fixture the service serves. `faults.fixture(network)` is the fixture, `{ name, on }`;
`faults.fromStart(network, names)` makes the network whole at the start of a story but for the
faults it asks for before its login. With `throughProxy` the Jest app goes through the proxy
too, which is how the two places are held to agree.

## What the driver takes from a phone and from Maestro

- **At rest before a touch.** A tap, the Back key and a swipe wait until no request is unanswered
  and the screen reads the same twice running, as Maestro waits for the screen to stop changing.
- **The window on top takes the touch.** A `Modal`, a system dialog or a sheet is a window over
  the app; on a stack, the screen on top is the screen. In a window, a layer drawn over the
  whole of what an element is in takes the touch meant for the element, unless it lets touches
  through (`pointerEvents`).
- **What is absent is looked for late.** A check that something is not on the screen first waits
  until what was done last has played out, as the Maestro flow does: an error the app shows a
  moment after a tap is seen.
- **After the Home key** nothing of the app is on the screen until it is opened again, by a
  launch or a link.
- **An id** in a story is an element's own, to the letter. In a fixture flow it is Maestro's: a
  pattern, in any case.
- **What counts as on the screen.** Android's test view includes what is hidden from screen
  readers; an iPhone leaves out what is hidden from VoiceOver and what is beside a modal view. A
  fully transparent element is on neither.
- **Which of several matches.** The innermost, then on Android one that is clickable, then the
  first in reading order.
- **Typing** goes to the field that holds the keyboard, and nowhere when none does. A field has
  it when a tap landed on it (or on a label laid over it that lets the touch through) or when
  the app gave it; on Android the first key goes to the first element that can take focus. A tap
  on a text beside a field gives it nothing.
- **A field that hides what is typed** (`secureTextEntry`) reads as its placeholder alone.
- **A fixture flow** fails by name on a command, or a field of one, that is not simulated
  (`index`, `enabled`, `below`); a tap at a `point` is known in a text field alone. A command
  with `optional: true` may go without what it looks for, and without nothing else.
- **Animations run in JavaScript**, so where they end reaches the element tree.

A failure names the step, the action and what the last tap pressed.

## Known gaps

- Nothing is laid out: how far a scroll goes, and what a strip along an edge covers, are
  estimates.
- On an iPhone, Maestro cannot see a text inside an accessible, labelled element; the driver
  does, so such a text needs an `iphone.labels` entry.
- A tap takes no time, so a press a phone loses when the app redraws the element under the
  finger is not lost here.
- `Keyboard.dismiss()` and `TextInput.clear()` are not simulated.
- A pass as an iPhone says how the app behaves as one, not that Maestro finds its way there.

## Its own tests

`pnpm test:jest` runs the driver and the virtual phone (`src/jest`) as both phones, at 100%
coverage, and needs no backend. As often as what works, a test checks what must fail: a story
that passes when it should not is the worst this can do. `@blinkbitcoin/story-contract/jest/testing`
has what an app's tests of its own stand-ins use, and `…/jest/flow` the reader of the fixture
flows (`runFlowFile`), which needs neither Jest nor React Native: a test can run a flow on an app
that only notes what is done to it.
