import { type SystemDialog } from './phone';
export declare const schemeOf: (url: string) => string | null;
/** Who takes an address: another app, this app itself, or nobody on the phone. */
export declare const takerOf: (url: string) => 'another app' | 'the app' | null;
/** A link of this scheme reached the app, which therefore takes them. A web page does not say so. */
export declare const notedAsOwn: (url: string) => void;
/**
 * The app comes to the front or leaves it, and its listeners are told, each change once
 * (React Native's RCTAppState.mm and AppStateModule.kt). An iPhone passes through `inactive`
 * on its way out and not on its way back; Android says that the window lost the person's
 * attention or got it, which an iPhone never does. Behind another app it cannot be in front.
 */
export declare const appGoes: (state: 'active' | 'background') => void;
/** A window the phone draws over the app: on top of it, and under another app that is over both. */
export declare const overTheApp: (window: SystemDialog) => void;
/** A window that was closed by the app and not by a person, who takes it away by closing it. */
export declare const takenAway: (window: SystemDialog) => void;
/** The app is opened again, or a person went back to it: whatever it had left for is gone. */
export declare const comeToFront: () => void;
/**
 * The app hands the phone an address or a page of settings, and another app is in front. The
 * virtual phone runs no other app, so its window reads what was opened and nothing of it. It
 * stays until a person goes back (Android's key, an iPhone's way back to the app) or the app
 * is opened again. What it leaves for next takes the window's place.
 */
export declare const leaveFor: (address: string) => void;
