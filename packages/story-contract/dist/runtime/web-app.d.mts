import type { Server } from 'node:http';
import type { PageSettings } from '../domain/web-app.mts';
import { type AppMetroConfig } from './web-app-build.mts';
export type WebAppOptions = {
    /** The app's root directory. Every other path starts there. */
    readonly rootDir: string;
    /** The name the app registers its root component under (`AppRegistry.registerComponent`). */
    readonly name: string;
    /** The app's own Metro configuration. */
    readonly metro: AppMetroConfig;
    /** The app's index module; `index.js` by default. */
    readonly index?: string;
    /**
     * A module of the app's that runs in the page before its index: it adds native modules and
     * played servers (`story-contract/web-app/phone`). What its default export returns is waited for.
     */
    readonly setup?: string;
    /** The app's stand-ins for libraries this package has none for, or another than its own. */
    readonly standIns?: Readonly<Record<string, string>>;
    /** Libraries that are told they run on Android, as the app is: its UI kit. */
    readonly toldAndroid?: readonly string[];
    readonly fonts?: {
        readonly folders: readonly string[];
        readonly families: Readonly<Record<string, string>>;
        readonly text: readonly string[];
    };
    /** Files the app asks for by an address of its own, such as a WebAssembly module. */
    readonly files?: Readonly<Record<string, string>>;
    /** What the page is told about the app: ../domain/web-app.mts. */
    readonly page?: Partial<Omit<PageSettings, 'name' | 'reactNative'>>;
    /** Fields the app asks for that the backend under test does not have. */
    readonly absent?: readonly string[];
    /**
     * An answer to a GraphQL request the backend under test has no data for, or a promise of it;
     * null or undefined for none.
     */
    readonly answer?: (body: string) => unknown;
    /** Where the bundle goes; `node_modules/.cache/story-contract/web/app.js` by default. */
    readonly bundle?: string;
};
export type WebAppPorts = {
    /** The page's own port. */
    readonly port: number;
    /** The port of the story proxy, or of the backend itself. */
    readonly backend: number;
};
export type WebApp = {
    readonly bundle: string;
    /** Font files the page asks for that are in none of the folders: text will look different. */
    readonly missingFonts: readonly string[];
    readonly build: () => Promise<void>;
    /** The server, once it listens. */
    readonly serve: (ports: WebAppPorts) => Promise<Server>;
};
export declare const webApp: (given: WebAppOptions) => WebApp;
type Environment = Readonly<Record<string, string | undefined>>;
/**
 * The program an app runs its web build with: `build`, or `serve` on WEB_PREVIEW_PORT with the
 * story proxy on STORY_PROXY_PORT behind it. Gives the server it started, if any.
 */
export declare const runWebApp: (app: WebApp, [command]: readonly string[], { env, say }: {
    readonly env: Environment;
    readonly say: (line: string) => void;
}) => Promise<Server | null>;
export {};
