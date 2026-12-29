/** The computer, as an Android emulator calls it: the app reads its own address from it. */
export declare const COMPUTER = "10.0.2.2";
/** A server the app's setup plays in the page itself: its answer, or null when it is not asked. */
export type Played = (url: string, body: unknown) => Response | null;
export declare const playServer: (server: Played) => void;
