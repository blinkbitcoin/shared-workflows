# The app's web build

`story-contract run --web` ([web.md](web.md)) plays the stories on a web build of the app. This
package makes that build and serves it: the app is unchanged, drawn by react-native-web on a page
the size of a phone's screen, and what a page does not have is stood in for. The app gives its
settings, and stand-ins for what only it uses.

It stands in for Android. It is not a web version of the app: nobody gets it, and a story that is
about the phone itself still needs a phone.

## Setting it up

```sh
pnpm add --save-dev react-dom react-native-web playwright-core   # optional peers of this package
```

One file is the program (`node web/app.mts build`, `node web/app.mts serve`):

```ts
import path from 'node:path';
import { runWebApp, webApp } from '@blinkbitcoin/story-contract/web-app';
import metro from '../metro.config.js';

const app = webApp({
  rootDir: path.dirname(import.meta.dirname),
  name: 'TheApp', // as in AppRegistry.registerComponent
  metro,
  setup: 'web/setup.ts',
  fonts: {
    folders: ['assets/fonts', 'web/fonts'],
    families: { 'Lato-Regular': 'Lato-Regular.ttf' },
    text: ['Lato-Regular'],
  },
});
await runWebApp(app, process.argv.slice(2), { env: process.env, say: console.log });
```

`serve` listens on `WEB_PREVIEW_PORT`, and passes on what the app asks to `STORY_PROXY_PORT`: the
story proxy (`@blinkbitcoin/story-contract/network`) or the backend itself. `webApp` also gives
`build()` and `serve({ port, backend })` for a program of the app's own.

| Setting       | What it is                                                                                  |
| ------------- | ------------------------------------------------------------------------------------------- |
| `rootDir`     | the app's root directory, absolute; every other path starts there                           |
| `name`        | the name its root component is registered under                                             |
| `metro`       | its Metro configuration                                                                     |
| `index`       | its index module; `index.js` by default                                                     |
| `setup`       | a module that runs in the page before the index (below)                                     |
| `standIns`    | module name → file: stand-ins of its own, also in place of this package's                   |
| `toldAndroid` | packages, or a whole scope, that are told they run on Android, as the app is: its UI kit    |
| `fonts`       | the folders fonts are in, family → file, and which families are text (they get the emoji)   |
| `files`       | address → file, for what the app loads by an address of its own, such as a WebAssembly file |
| `page`        | what the page is told (below)                                                               |
| `absent`      | GraphQL fields the app asks for that the backend under test does not have                   |
| `answer`      | an answer to a GraphQL request the backend has no data for; null for none                   |
| `bundle`      | where the bundle goes; `node_modules/.cache/story-contract/web/app.js` by default           |

`page` holds `version` and `build`, `metroPort` (the port the app believes Metro has, for an app
that finds its backend from it; the page's own by default), `env` (what `react-native-config`
gives), `remoteConfig` (what the Firebase console sets), and `hosts`: an outside address → where
the page's server answers for it. A story never reaches an outside address, so each one that a
story needs has a row, such as `'https://api.example.com': ''`.

## The setup module

```ts
import { addNativeModules, playServer } from '@blinkbitcoin/story-contract/web-app/phone';

addNativeModules({ CaptchaModule: { show: () => {} } });
playServer((url) => (url.startsWith('https://pay.example.com/') ? Response.json({}) : null));

export default async () => {}; // waited for before the app starts
```

`@blinkbitcoin/story-contract/web-app/phone` is what the app's stand-ins work with too: `store`
(what outlives a restart of the app), `files`, `phone`, `listeners`, and `strict`, which makes a
library's missing member fail by name rather than do nothing.

## What stands in

| Where                | What                                                                                                                               |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `src/web-app/phone/` | what a phone does and a page cannot: storage, keychain, clipboard, permissions, camera, NFC, Firebase, and the hosts the app knows |
| `src/web-app/drawn/` | what native code draws: the map, the keyboard, blur, gradients, web views, the stack's header                                      |
| `src/web-app/page/`  | the page itself, `react-native` as the app sees it, touches, and the style rules a page needs                                      |

`src/runtime/web-app-stand-ins.mts` has the list. A native library that is in neither list stops
the build at the module it cannot bundle, or fails by name when a story reaches it.

Text in the system font needs Android's own fonts in one of the `fonts.folders`; `serve` names the
ones that are missing, and draws in another font without them. They come from any running emulator:

```sh
for font in Roboto-Regular NotoColorEmoji NotoColorEmojiFlags; do
  adb pull "/system/fonts/$font.ttf" web/fonts/
done
```

## What a green story does not say

- The map has no streets, the keyboard and the camera are drawings, and the system's own dialogs
  do not appear.
- Speed, memory, native crashes, notifications and NFC are not tested.
- The pictures are close to Android's, not the same: they are a way to review a screen.
