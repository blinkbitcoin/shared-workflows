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
     config: 'jest/jest.config.ts', // the Jest configuration of step 4
     ignore: ['ios/**', 'android/**'], // optional: files no story in Jest reads (--affected)
     texts: ['app/i18n/en/index.ts'], // optional: the files of the app's own texts (--affected)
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
     otherApps: ['whatsapp'], // optional: other apps on the phone, by the scheme they open
     ownSchemes: [], // optional: the app's own, beside those a story opens a link with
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

5. Compile, start the backend and the fixture service, and run:

   ```sh
   story-contract compile --config story-contract.config.mts
   story-contract run --jest --config story-contract.config.mts
   ```

## Running them

`run --jest` needs `contract.jest.config`, the configuration of step 4, relative to the config
module. `contract.jest.command` is the app's Jest, `['pnpm', 'exec', 'jest']` when unset.

```sh
story-contract run --jest --config story-contract.config.mts --id send-076 --phone android
```

- Every story runs twice, as Android and as iPhone, the two projects of the configuration, one
  after the other: never two runs against one backend at once. `--phone` picks one.
- The stories that claim what one story at a time can hold (`exclusive`, below) run after the
  rest, one at a time. The others run side by side, as many as Jest picks, or `--workers`.
- The committed tests run, and a test that is missing or not what `compile` writes fails the
  run before Jest starts.
- Nothing runs a second time. A red story fails the command, with the step that failed and why;
  a story Jest said nothing of is red too.
- Jest failing with no story red (a coverage floor, an error outside every test) fails the
  run too, and a file that failed around its story, in an `afterAll` say, makes it red.
- `<reports>/run-jest.json` has a row for each story and phone (`green`, `red` or `skipped`,
  with the reason). A run that does not get to its end leaves no report.

`--smoke`, `--without`, `--shard` and `--reports` work as for every run ([cli](cli.md)).

### Only what a change can affect

```sh
story-contract run --jest --config story-contract.config.mts --record
story-contract run --jest --config story-contract.config.mts --affected reports/files-run.json
```

`--record` also writes `<reports>/files-run.json`: the commit, and for each story that passed the
app's files it ran and the texts it looked for on screen. A file counts when a function of its own
is called; loading it does not, for an app loads all its screens when it starts. Only TypeScript is
noted. The app's root is the directory `story-contract` runs in, and the configuration's `rootDir`.

`--affected` takes such a record and compares the working tree with its commit, which git must
have. It runs:

- the stories that ran a changed file, when only the insides of its functions changed, and those
  whose generated test changed;
- for a file `contract.jest.texts` names (an object of strings and lists of strings, in TypeScript
  or JSON), the stories that looked for a changed text, as it was or as it is. Texts filled in by
  `{name}` are understood; a change to one filled in another way (`{{name}}`, `%s`, a plural)
  counts as a change to code;
- the stories the record does not have: new since, or red then;
- the smoke set (`contract.smoke`), when there is one.

A file whose code is the same without its types and comments has not changed. Markdown, `docs/`,
type declarations, unit tests, what `compile` reads and writes, and `contract.jest.ignore` are
passed over, unless a story is recorded to run the file.

Every story runs when the change cannot be told from the record:

- a file changed in what it does as it loads, such as an exported constant or a call outside any
  function: a story sees that without calling a function of the file;
- no story is recorded to run the changed file;
- a file is new or gone, and no changed file came to import it or stopped to. One for a single
  phone (`.ios.`, `.android.`, `.native.`, `.web.`) or in `__mocks__` is loaded without an import
  that names it, so it always counts here;
- there is no record, or git cannot tell what changed since its commit.

The run says why, and so does `affected` in `run-jest.json`: `of`, how many stories could run;
`picked`, how many the change picked; and `why`, null when they were picked.

With `--shard` the stories are dealt out before the change has a say, so machines that compared
with different records still play every story one of them would.

Not seen: a story that would run a changed file only because of the change, and a file git does
not track yet. Run them all before a release.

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
simulated throws by name, a default export too, so a story never passes on a guess. (Analytics
and crash reporting take every call, and a library that only draws is a view for every name
with a capital.) Each story has a phone of its own: when it ends, whatever it left on the
phone is gone, the app's files on the computer too.

- **Libraries.** `src/jest/phone/libraries.ts` lists the native libraries it stands in for; one
  the app does not have installed is left out. The app's own go in its setup file: `jest.mock`
  for a library, `addNativeModules(() => ({ … }))` for a native module reached by name.
  `phone()` is the state, `strict(name, members)` makes a stand-in whose other members throw,
  and `never()` is the answer a stopped app never gets.
- **A release build** is the same JavaScript with `__DEV__` off, which is what gates developer
  screens and test links in a store bundle. Opening a link only a debug build understands
  (`debugOnly`) fails the step there, saying what it was for.
- **The app's process** ends as a phone ends it: at once, with its timers, requests and sockets,
  before React takes its screens down. What the app would save or send as a screen goes is
  neither saved nor sent. A clean launch (`clearState`) keeps what the story has to report: a
  refused host, a failed request, an error.
- **Over the app.** An alert, a share sheet, a fingerprint prompt and the in-app browser are
  the system's: while one is up it is all a story sees, and a tap on its button answers it. No
  permission is asked about in a window: each is granted, or is what the test put in
  `phone().permissions`, which the location and the camera go by too.
- **Another app.** An address the app opens (`Linking.openURL`), the settings and an Android
  intent leave the app: a window that reads the address is over it and the app is in the
  background, until Back, a link, or a launch that does not stop the app. A phone opens web
  pages, calls, messages, mail, maps and its store; any other scheme is refused, as on a phone
  without that app, unless the test puts it there (`otherApps`, or `phone().otherApps`). A link
  with a scheme of the app's own (`ownSchemes`, and any a story opened a link with) comes back
  to the app.
- **The network is sealed.** The app reaches this computer, and the hosts it is given. A request
  to any other host fails the story, naming the host, and so does an answer that sends the
  request on to one. `localhost` is this computer on both phones, `10.0.2.2` on Android alone.
  `STORY_NETWORK_LOG=<file>` keeps every address asked for and where the request went.
- **Node's network modules** (`http`, `https`, `http2`, `net`, `tls`, `dgram`, `dns`) are on no
  phone. Once the app has started, whatever loads one gets it with nothing in it that connects:
  a call throws by name and fails the story. The test and its setup files load before the app
  and keep the real ones; a stand-in made as the app starts, whose library needs one, loads that
  library at the top of the setup file, or takes the module with `jest.requireActual`.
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
- The app runs in Node, and what Node has and a phone does not is there for it: `Buffer`,
  `crypto.getRandomValues`, `process`, and modules that reach no network, such as `node:fs`. An
  app that forgot a polyfill, or a library that reads the computer's own files, passes here.
- Another app is its address and nothing more: an iPhone asks before a call and here does not,
  and a web link the phone would hand to the app itself (a universal link) opens the browser.
  On an iPhone Back is the way back from there.
- An iPhone app is `inactive` on its way to the background and not under a system prompt (Face
  ID, the NFC sheet, a call); an Android app stays `active`, with its window's focus, under the
  share sheet, the photo picker and a dialog.
- An answer of a host in `reachable` is read as it comes in, where React Native's `fetch` waits
  for all of it.
- There is no `XMLHttpRequest`: a library that can only ask with that fails.
- A pass as an iPhone says how the app behaves as one, not that Maestro finds its way there.

## Its own tests

`pnpm test:jest` runs the driver and the virtual phone (`src/jest`) as both phones, at 100%
coverage, and needs no backend. As often as what works, a test checks what must fail: a story
that passes when it should not is the worst this can do. `@blinkbitcoin/story-contract/jest/testing`
has what an app's tests of its own stand-ins use, and `…/jest/flow` the reader of the fixture
flows (`runFlowFile`), which needs neither Jest nor React Native: a test can run a flow on an app
that only notes what is done to it.
