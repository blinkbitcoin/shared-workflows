# The app's web build

`story-contract run --web` ([web.md](web.md)) plays the stories on a web build of the app. This
package makes that build and serves it: the app is unchanged, drawn by react-native-web on a page
the size of a phone's screen, and what a page does not have is stood in for. The app gives its
settings, and stand-ins for what only it uses.

It stands in for Android. It is not a web version of the app: nobody gets it, and a story that is
about the phone itself still needs a phone.

## Setting it up

```sh
pnpm add --save-dev react-dom react-native-web @react-native/metro-config playwright-core
```

The build needs these versions or newer, and stops naming each one that is missing or too old:

| Package                      | Oldest version |
| ---------------------------- | -------------- |
| `react`, `react-dom`         | 19.0           |
| `react-native`               | 0.88           |
| `react-native-web`           | 0.22           |
| `@react-native/metro-config` | 0.88           |

`react-dom` and `react-native-web` are optional peers of this package in any version, so that an
app that builds nothing for a browser can have the ones it has. `@react-native/metro-config` is
where the build finds the app's own Metro. It is in every bare app; an Expo app adds it.

The app is in a repository of its own, with its `node_modules` in its root directory. A monorepo
is not supported: see [Known gaps](#known-gaps).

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

`serve` needs a build, and listens on `WEB_PREVIEW_PORT` for pages on this computer, by the name
`localhost` or `127.0.0.1` and no other. Of the app's files it hands out the bundle, the fonts,
`files`, and the kinds of asset its Metro has (`resolver.assetExts`). It passes on what the app asks to `STORY_PROXY_PORT`: the
story proxy (`@blinkbitcoin/story-contract/network`) or the backend itself. `webApp` also gives
`build()` and `serve({ port, backend })` for a program of the app's own.

| Setting       | What it is                                                                                  |
| ------------- | ------------------------------------------------------------------------------------------- |
| `rootDir`     | the app's root directory; every other path starts there                                     |
| `name`        | the name its root component is registered under                                             |
| `metro`       | its Metro configuration; its own `resolver.resolveRequest` is asked after the stand-ins     |
| `index`       | its index module; `index.js` by default                                                     |
| `setup`       | a module that runs in the page before the index (below)                                     |
| `standIns`    | module name → file: stand-ins of its own, also in place of this package's                   |
| `toldAndroid` | packages, or a whole scope, that are told they run on Android, as the app is: its UI kit    |
| `fonts`       | the folders fonts are in, family → file, and which families are text (they get the emoji)   |
| `files`       | address → file, for what the app loads by an address of its own, such as a WebAssembly file |
| `page`        | what the page is told (below)                                                               |
| `absent`      | GraphQL fields the app asks for that the backend under test does not have                   |
| `answer`      | an answer (or a promise of one) to a GraphQL request the backend has no data for, else null |
| `bundle`      | where the bundle goes; `node_modules/.cache/story-contract/web/app.js` by default           |

`page` holds `version` and `build`, `metroPort` (the port the app believes Metro has, for an app
that finds its backend from it; the page's own by default), `env` (what `react-native-config`
gives), `remoteConfig` (what the Firebase console sets), and `hosts`: an outside address → where
the page's server answers for it. A story never reaches an outside address, so each one that a
story needs has a row, such as `'https://api.example.com': ''`. The first row an address starts
with is taken, so a longer address goes above a shorter one it starts with.

The app is told what it is told on an Android emulator: its bundle came from the computer, at
`http://10.0.2.2:<metroPort>`. Of that address only the page's own port is answered as it is. An
app whose backend has a port of its own there needs a row for it, and so does one that asks
`metroPort` for something when that is not the page's port:

```ts
page: { hosts: { 'http://10.0.2.2:4455': '', 'ws://10.0.2.2:4455': '' } },
```

`absent` and `answer` are for requests to the path `/graphql` on the page's server, which is where
such a row has to lead. An app whose GraphQL has another path gets there with a row as well:
`'https://api.example.com/query': '/graphql'`, and the backend is asked at `/graphql` then.

## The setup module

```ts
import { addNativeModules, playServer } from '@blinkbitcoin/story-contract/web-app/phone';

addNativeModules({ CaptchaModule: { show: () => {} } });
playServer((url) => (url.startsWith('https://pay.example.com/') ? Response.json({}) : null));

export default async () => {}; // waited for before the app starts
```

Native modules are named here one by one. One that nobody added fails by name when the app or a
library asks for it; `null` says that an Android phone has none either, as in
`addNativeModules({ OnlyOnAnIPhone: null })`.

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
the build at the module it cannot bundle, or fails by name when a story reaches it. So does what a
stand-in does not have: `[web] react-native-fs.ExternalDirectoryPath has no stand-in in the web
build`. Only `react-native-config` answers undefined, for a setting that is not set, as on a phone.

A file of React Native's own, such as `react-native/Libraries/Utilities/Platform`, may be asked
for, as many a library does for phones alone. Reading something of it fails by the file's name; an
app that does need it gives a stand-in by that name in `standIns`.

`@react-native-async-storage/async-storage` is as version 3 has it (`getMany`, and
`createAsyncStorage(name)` with a store for each name); the older `multiGet` and its like fail by
name. `react-native-fs` has folders as a phone has: a file is written into one that is there.

Text in the system font needs Android's own fonts in one of the `fonts.folders`; `serve` names the
ones that are missing, and draws in another font without them. They come from any running emulator:

```sh
for font in Roboto-Regular NotoColorEmoji NotoColorEmojiFlags; do
  adb pull "/system/fonts/$font.ttf" web/fonts/
done
```

## Known gaps

What a green story does not say, and what the web build does not do:

- The map has no streets, the keyboard and the camera are drawings, and the system's own dialogs
  do not appear.
- Speed, memory, native crashes, notifications and NFC are not tested.
- A link that leaves the app (`Linking.openURL`), and the phone's settings, leave the app on screen:
  a phone shows the other app, and nothing of this one, until the person comes back.
- An app that watches its position hears where the phone is when it starts to, and not that a
  story moved it.
- Libraries' older ways to be called, such as `analytics().logEvent()` of Firebase, fail: the
  stand-ins have the functions by themselves.
- An app in a monorepo is not supported. Code in a package beside the app's root directory is told
  that it runs on the web, images outside that directory are not found, and packages are looked
  for in the app's own `node_modules`.
- The pictures are close to Android's, not the same: they are a way to review a screen.
