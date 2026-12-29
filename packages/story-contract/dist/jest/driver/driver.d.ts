import { type PlayedServer } from '../phone/phone';
/**
 * What a step points at: what an element must read as, or the id it carries. The plans are
 * compiled for Android; where the app words a thing another way on an iPhone, `iphone` is the
 * wording there ("Google Drive", "Apple iCloud"). An `id` is the element's own, to the letter,
 * as a story names it. A pattern covers the whole of what it is held against, in any case:
 * `idPattern` is what a Maestro flow means by `id`.
 */
export type Target = {
    text: string;
    iphone?: string;
} | {
    pattern: string;
} | {
    id: string;
} | {
    idPattern: string;
};
type Direction = 'up' | 'down' | 'left' | 'right';
export type AppUnderTest = {
    /** The app's root component, required anew: every start is a new JavaScript runtime. */
    load: () => React.ComponentType;
    /** What reads as the way back on a screen, for a phone without a back key. */
    backButton: Target;
    /** Where the fixture service listens (`story-contract fixtures`). */
    fixturesUrl: string;
    /** The Maestro flow that follows each fixture on the phone: `contract.fixtureFlows`. */
    fixtureFlows: Record<string, string>;
    /**
     * Fixtures that are about the phone and not the backend, which the test carries out itself
     * and does not ask the fixture service for: a network fault, which on an emulator the
     * service's proxy applies and here the phone's own network does.
     */
    localFixtures?: Record<string, (params: Record<string, string>) => Record<string, string> | Promise<Record<string, string>>>;
    /**
     * The part of a fixture's request that is about the phone, carried out before the service
     * is asked: it gets the request and returns what is left of it for the service.
     */
    onPhone?: (name: string, params: Record<string, string>) => Record<string, string>;
    /** Whether the stand-ins send the app's backend requests through the story proxy. */
    throughProxy?: boolean;
    /** Outside hosts the app asks and does without when they do not answer. */
    unreachable: readonly string[];
    /** Outside hosts the app may reach: a host, or `.suffix` for every host under it. */
    reachable: readonly string[];
    /** GraphQL fields the app asks for that the backend under test does not have. */
    absentOnBackend: readonly string[];
    /** Outside addresses a local server answers for: the start of an address, to its stand-in. */
    standIns: Readonly<Record<string, string>>;
    /** Outside servers the test plays itself: the start of an address, to what answers there. */
    servers: Readonly<Record<string, PlayedServer>>;
    /** Address schemes of other apps on the phone the app opens, beside a phone's own: `whatsapp`. */
    otherApps?: readonly string[];
    /** Schemes the app itself takes. One the story opens a link with is known without it. */
    ownSchemes?: readonly string[];
    /** What the app's Firebase console sets in Remote Config, which a fetch brings to the phone. */
    remoteConfig: Readonly<Record<string, string>>;
    /**
     * What a link asks of the app that only its debug build does (a test login, a developer
     * switch), or null for a link every build takes the same way.
     */
    debugOnly: (link: string) => string | null;
};
/** How long a check waits for the app to show something: the Maestro output's SHOW_MS. */
export declare const SHOW_MS = 15000;
/** How long a check right after a start waits: the Maestro output's START_MS. */
export declare const START_MS = 180000;
export declare class Driver {
    private library;
    private user;
    private focused;
    /** The last tap landed where its target had been, on a screen that had moved on without it. */
    private missed;
    /** What the last tap pressed, for a failure's message. */
    private lastTap;
    /** How many times the phone's keyboard had moved when the last tap landed. */
    private keyboardMoves;
    private startPending;
    /** The Home key was pressed: the phone's home screen is up, and the app runs behind it. */
    private atHome;
    /** When the last thing done to the app was done. */
    private actedAt;
    /** The element the story last scrolled to, which is then in the middle of the screen. */
    private centred;
    private readonly scrolled;
    private readonly laidOut;
    private readonly dialogHosts;
    /** What each fixture answered: `output.<fixture>` in a Maestro flow. */
    readonly outputs: Record<string, Record<string, string>>;
    private readonly app;
    constructor(app: AppUnderTest);
    get platform(): 'android' | 'ios';
    /** Starts the app, after clearing its data when asked: Maestro's launchApp. */
    launch({ clearState, stopApp }: {
        clearState: boolean;
        stopApp?: boolean;
    }): Promise<void>;
    /** The app's process ends; what it stored stays. */
    stop(): Promise<void>;
    /** The story is over: an app launched last is still started, so that one that cannot start fails. */
    end(): Promise<void>;
    /** A link opened on the phone: delivered to the running app, or what a stopped app starts with. */
    openLink(url: string): Promise<void>;
    /** The Home key: the app goes to the background and stays there until it is opened again. */
    background(): Promise<void>;
    /**
     * Back: Android's back key. An iPhone has none (Maestro's `back` does nothing there), so the
     * step is what a person does to go back on one: the screen's back button; with a sheet or
     * dialog up, a drag down or a tap beside it, which asks the window to close as Android's key
     * does; with neither, a swipe from the left edge, which the stack answers unless the screen
     * switched the gesture off. A story about the swipe itself says so, and the back button is
     * then left alone; and one that stands before a prompt an iPhone closes by a button alone
     * names the button.
     */
    back({ iphone }?: {
        iphone?: 'swipe' | {
            tap: string;
        };
    }): Promise<void>;
    setNetwork({ online }: {
        online: boolean;
    }): Promise<void>;
    setLocation(latitude: number, longitude: number): void;
    /**
     * A story's wait. Maestro ends every command by waiting for the screen to stop changing, so
     * the wait starts once what was done before it has played out: what a text typed last
     * brought up is there, and has come to rest, before the time asked for begins.
     */
    wait(ms: number): Promise<void>;
    /** Time passing and nothing else: the pause between the taps of one Maestro command. */
    delay(ms: number): Promise<void>;
    /** There is no keyboard on the virtual phone, so nothing it could cover. */
    hideKeyboard(): Promise<void>;
    /** Asks the fixture service, and keeps its answer as Maestro's fixture script does. */
    fixture(name: string, params: Record<string, string>): Promise<void>;
    /** A fixture, then its flow on the phone: the same Maestro file the emulator runs. */
    runFixture(name: string, params: Record<string, string>): Promise<void>;
    setDevSwitch(name: string, on: boolean): Promise<void>;
    tap(target: Target, timeoutMs?: number): Promise<void>;
    /**
     * A tap on a point of an element. Nothing is laid out, so what is at that point is known only
     * where the element is one thing all over: a text field.
     */
    tapField(target: Target, timeoutMs?: number): Promise<void>;
    /** What takes a press on an element: the nearest thing around it that listens for one. */
    private takerOf;
    /** Types into the field tapped, or the one in focus. Nothing to type clears it. */
    type(text: string, target: Target | null): Promise<void>;
    /**
     * Keys go to the field that has the keyboard, and nowhere when none has it: Maestro types
     * blind, and its inputText, eraseText and Enter pass with no field to take them.
     */
    typeFocused(text: string): Promise<void>;
    erase(): Promise<void>;
    /** The keyboard's Enter key, on the field in focus. */
    submit(): Promise<void>;
    /** Scrolls until the target is on screen, drawing more of a long list on the way. */
    scroll(until: Target | null, direction?: Direction, timeoutMs?: number): Promise<void>;
    /**
     * A swipe across the screen goes to what is on top: a window over the app's when there is
     * one. A view there that follows a finger takes it (a sheet pulled down); or else it moves
     * what scrolls there, and pulled down from the top, a list that refreshes does. A swipe on an
     * element is that element's own gesture.
     */
    swipe(from: Target | null, direction: Direction): Promise<void>;
    /** Flips the switch unless it is already as asked, does what the app then asks, and checks it. */
    setSwitch(target: Target, on: boolean, after: () => Promise<void>): Promise<void>;
    /** In any case: the Maestro output only warns when the screen has the text in another case. */
    expectVisible(target: Target, timeoutMs?: number): Promise<void>;
    /** Looks once what was done last has played out, as the Maestro output does before its look. */
    expectNotVisible(target: Target, timeoutMs?: number): Promise<void>;
    /** Whether it is on screen now, once the screen has stopped changing: a Maestro `when`. */
    isVisible(target: Target): Promise<boolean>;
    /**
     * The target comes after the anchor. Nothing is drawn here, so "below" is the order from the
     * top of the screen down: the order of the tree, which is lower on a screen laid out top to
     * bottom, with a screen's header first, since that is drawn along its top wherever it is in
     * the tree.
     */
    expectBelow(target: Target, anchor: Target): Promise<void>;
    expectEnabled(target: Target, enabled: boolean): Promise<void>;
    expectSwitch(target: Target, on: boolean | null): Promise<void>;
    /** Lets what is moving on the screen come to rest: Maestro's waitForAnimationToEnd. */
    settleScreen(): Promise<void>;
    /** What the screen reads, for a failure's message. */
    screenText(): string;
    private clearAppData;
    private start;
    private appState;
    private need;
    private interact;
    /**
     * What was done last has played out: all the app timed, when it was done, to happen within
     * the time Maestro watches the app after a touch has happened, and the screen is at rest.
     * A phone gives the app that time before the next key; here a story is never slower than
     * the app, so a key would land before a sheet the app opens a moment after a tap.
     */
    private playedOut;
    /** Lets what the last action started reach the screen. */
    private settle;
    private pause;
    /**
     * Nothing asked of the backend is unanswered, and the screen is the same twice running: what
     * it reads, and where each element is, since one that slides or fades is still changing.
     */
    /** Waits for the screen to come to rest; false when it was still changing when the wait ran out. */
    private settled;
    private press;
    /**
     * A finger down on an element and up again, taken by the nearest thing around it that takes
     * a press. Both in one instant: a finger that stays down while time passes loses its press
     * when the app draws the element anew meanwhile, on a phone as here, and whether it does is
     * then a matter of chance (an app that asks its backend again and again redraws all along).
     */
    private fingerOn;
    /** Whether `pointerEvents`, its own or that of what is around it, lets an element be touched. */
    private takesTouches;
    /**
     * A tap is a finger put down and lifted. An element that is the whole area of a drag
     * gesture takes it as that gesture does on a phone: the drag begins where the finger is,
     * the middle of the element, and fails when the finger lifts without having moved.
     */
    private touch;
    /**
     * What a finger on an element lands on: the element, or the layer drawn over the same spot. A
     * layer is another child of the same parent, or of a parent further out in the same window,
     * laid over the whole of it. One that lets touches through (`pointerEvents` none) never takes
     * the finger itself: with no layer over it, that reaches what is around it.
     */
    private landsOn;
    /** The topmost of the elements beside this one that is drawn after it, and over all of it. */
    private layerOver;
    private pointerEvents;
    /**
     * Laid over the whole of its parent, drawn, and taking touches itself. One that is fully
     * transparent takes them on Android all the same, and on an iPhone does not.
     */
    private covers;
    /** The control an element is, or is part of: the nearest thing around it that takes a press. */
    private controlOf;
    /** Whether the control a press on this element reaches says it is disabled. */
    private greyedOut;
    /**
     * Types into a field whose text is all selected: the first key replaces what it held, the
     * rest follow it. The events are the ones a phone's field sends, in its order: touched and
     * in focus, the selection, each key and the text it leaves, then the field is left, as at
     * the end of every typing here. A key past the field's longest text is pressed and changes
     * nothing; a field that is not editable takes none.
     */
    private typeOver;
    /**
     * The field the keyboard types into, or null when no field has it. The app may move the
     * keyboard itself (a field that asks for it as it appears, or is handed it in code): where
     * it went since the last tap is where it is. Otherwise it is where that tap put it, or else
     * where the app put it before. After a tap that pressed nothing, none has it.
     */
    private focusedField;
    /**
     * A key that arrives while nothing has focus: Android then gives focus to the first view on
     * the screen that can take it, top window first, in the order of the tree, and the key with
     * it. A text field there has the keyboard from then on; a button does nothing with a letter.
     * An iPhone gives focus to nothing, and the key is lost.
     */
    private focusedByAKey;
    /**
     * The field a tap on an element gave the keyboard: the element itself, or a field in it, or
     * one under it when the element is laid over it and lets the touch through (a label that sits
     * in the field until it is filled in). A text beside a field gives it nothing.
     */
    private fieldAt;
    private within;
    private scrollables;
    /** Moves everything that scrolls one screen further, as a finger dragging the screen does. */
    private scrollBy;
    /**
     * A finger dragged across the screen, as React Native's responder system hands it out: the
     * views under it are asked, the innermost first, whether they take a touch that has started
     * or one that moves, and the first to say yes gets the whole drag, up to its release.
     * Nothing is laid out here, so for a swipe across the screen every view on top counts as
     * under the finger.
     */
    private dragAcross;
    /**
     * Whether an element is in a strip along the top or bottom edge of the screen: a view laid
     * over the others (`position: absolute`) that is pinned to one of the two edges and not the
     * other, with no height of its own, is as tall as what it holds and sits at that edge (a
     * message that slides in from the top, a bar along the bottom). Nothing is laid out here, so
     * this is read from the style, and such a strip is taken to end short of the middle.
     */
    private alongAnEdge;
    /**
     * A swipe on an element with a drag gesture of its own (react-native-gesture-handler): the
     * nearest one around it that starts when a finger moves this way gets the finger's path. A
     * control gets it from its middle to past the edge of the screen, as gesture-handler's own
     * test helper sends it; a page or a sheet, written with the builder, as far as Maestro's
     * swipe goes (`dragLoose`).
     */
    private drag;
    /**
     * A swipe across a window over the app's (a modal), where no view took the finger through
     * the responder system: a sheet there with a drag gesture of its own takes it, as it follows
     * a finger put anywhere on it. Every view fills its window here, so the finger is on the
     * sheet. The app's own window is left alone: a view with a drag there is one control among
     * the others, which a swipe across the screen may pass by, and a story names it instead.
     */
    private dragOnTop;
    /**
     * The drag among the gestures attached to an element: those whose tags it carries (made with
     * the hooks, and kept in gesture-handler's own registry), and those of a detector
     * around it written with gesture-handler's builder API (`Gesture.Pan()`), which attaches
     * them to the element in native code and leaves no trace of them on it. The detector is one
     * of the components between the element and the next element out.
     */
    private dragOn;
    /**
     * Whether a drag gesture starts when a finger moves across the screen this way, by
     * gesture-handler's own rule: it fails past a fail offset, starts past an active offset, and
     * with neither set starts on any move.
     */
    private startsOn;
    /** A setting that may be a plain value or one of Reanimated's shared values. */
    private plain;
    /**
     * A sideways swipe that names no element, or one outside any drag: a pager written with
     * gesture-handler's builder API (`Gesture.Pan()`), which leaves no trace of its gesture on
     * the elements. The newest such drag that is switched on and goes that way gets it, as the
     * screen on top is the newest.
     */
    private dragLoose;
    /**
     * The finger's whole path, from the middle of the element to past the edge of the screen, in
     * the events gesture-handler's native side sends: it begins, becomes active, moves, ends.
     * No move comes after the end, unlike from gesture-handler's own test helper: a gesture that
     * takes one as a move undoes what its end began.
     */
    private sendDrag;
    /** A finger's states on a gesture, each with how far it has moved from the middle of the element. */
    private sendGesture;
    /** gesture-handler's own registry of what is attached, in the copy the app loaded. */
    private gestures;
    /**
     * The drag of an element. A control's (made with the hooks) comes once it has been measured:
     * drawn anew, it has a new one. A page or a sheet, written with the builder, is not the size
     * of a control, and what size it is nothing here can say.
     */
    private dragReadyOn;
    /**
     * A phone has measured every view before a finger reaches it. Nothing is measured here, so
     * the views around a gesture that ask for their size get one before it starts.
     */
    private layOut;
    private waitFor;
    private scoreOf;
    /**
     * The element Maestro picks among several that match: one in the exact case before one in
     * another, never one with a match inside it (the innermost is what it points at), on Android
     * one that takes a click before one that does not, and then the first in reading order.
     */
    private find;
    /** The best matches among what is on screen, in reading order, each the innermost of its own. */
    private matching;
    /**
     * The matches a scroll has left on the screen. A story that scrolled to an element has it in
     * the middle of the screen, as Maestro centres what it scrolls to, and what is far from it in
     * the same list has gone off the edge, where Maestro does not find it. Nothing is laid out
     * here, so how far is not known and it is counted in texts instead: a match with fewer than
     * HALF_A_SCREEN texts between it and the element is taken to be on the screen with it (a row
     * and the heading above it stay together), and failing any, the closest one is. A match
     * outside the list does not move with it.
     */
    private leftByScroll;
    /** What an element reads as to a person or a screen reader: its text, label, value, hint. */
    private readings;
    /**
     * Whether the phone keeps an element, and all in it, from what reads the screen for a test.
     * An iPhone gives a test the tree it gives a screen reader, so what is hidden from the one
     * (`accessibilityElementsHidden`, `aria-hidden`, what is beside a view that says it is modal)
     * is hidden from the other. Android gives a test every view it has laid out, those marked
     * not important for accessibility included (UiAutomator, which Maestro reads the screen
     * through, asks for them): nothing a screen reader is told hides a view there. Neither sees
     * what is not laid out at all.
     */
    private keptFromTests;
    /**
     * Every element a person could see, in reading order. One that is fully transparent is not
     * seen, nor is anything in it: how a message that slid away stays in the tree. A modal is a
     * window of its own above the app's, so while one is open the topmost one is the screen. With
     * the app in the background there is nothing of it to see.
     */
    private onScreen;
    /** The topmost window over the app's own, if one is up (`aWindow`). */
    private windowOnTop;
    /** What a finger on the screen can reach: what the topmost window holds, or else the app's own. */
    private onTop;
    private hostsOf;
    /**
     * What is on screen from its top down: the order of the tree, but with each screen's header,
     * and all in it, ahead of the rest of that screen.
     */
    private fromTheTop;
    /**
     * What of an element's children is in the window. react-native-screens takes a screen it is
     * told is inactive (`activityState` 0: a tab that is not the open one) out of the window,
     * views and all, and a stack of screens shows only its top one. A header it is told to hide
     * (`hidden`: the screen's `headerShown: false`) is not drawn either, nor are the buttons and
     * title it holds: an iPhone hides the navigation bar, Android takes the toolbar out.
     */
    private shown;
    /**
     * Whether an element says it is enabled: it and what is around it, up to the control it is
     * part of. What that control is in has its own say about itself only: a card that is
     * switched off as a button leaves the buttons in it as they are.
     */
    private enabled;
    private switchState;
    private waitForSwitch;
    /**
     * Puts a finger on a switch. The system's own turns over under it and reports the change, no
     * press of it reaching the app, unless it is switched off, or the finger lands elsewhere. One
     * the app draws itself is pressed.
     */
    private flip;
}
export {};
