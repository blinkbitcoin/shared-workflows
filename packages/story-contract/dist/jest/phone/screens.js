import { phone } from './phone';
/**
 * How long each of the library's Android transitions runs, from its own animation files
 * (android/src/main/res, Android 13 on): any not named here is the default.
 */
const ANDROID_MS = {
    default: 450,
    none: 20,
    fade: 150,
    fade_from_bottom: 350,
    slide_from_bottom: 400,
    slide_from_right: 400,
    slide_from_left: 400,
    ios_from_right: 200,
    ios_from_left: 200,
};
/** An iPhone's own push, and the library's default for the animations it runs itself there. */
const IPHONE_PUSH_MS = 350;
const IPHONE_OWN_MS = 500;
/** How long the move takes. The first screen of a stack is there at once, on either phone. */
const transitionMs = (by) => {
    const { stackAnimation = 'default', transitionDuration = IPHONE_OWN_MS } = by ?? {
        stackAnimation: 'none',
    };
    if (phone().platform === 'android')
        return ANDROID_MS[stackAnimation] ?? ANDROID_MS.default;
    if (stackAnimation === 'none')
        return 0;
    return stackAnimation === 'default' ? IPHONE_PUSH_MS : transitionDuration;
};
/**
 * What the app gets from `requireNativeComponent`: React Native's own Jest stand-in for every
 * native view but a stack of screens and the screens in it.
 */
export const requireNativeComponent = () => {
    const { Children, cloneElement, createContext, createElement } = jest.requireActual('react');
    const standIn = jest.requireActual('@react-native/jest-preset/jest/mocks/requireNativeComponent')
        .default;
    /** Where a screen is in the stack that holds it: null for a screen no stack holds (a tab's). */
    const PlaceInStack = createContext(null);
    /** The stack's screen a stack is right inside of, which takes it along when it moves. */
    const ScreenAround = createContext(null);
    const screen = (name) => {
        const Base = standIn(name);
        return class Screen extends Base {
            static contextType = PlaceInStack;
            inside = new Set();
            // What it was told last, as the library keeps it: it is told each thing once, and that
            // it leaves only after it was told that it comes.
            coming = false;
            shown = false;
            mounted = false;
            pending = new Set();
            place() {
                return this.context;
            }
            get moving() {
                return phone().running.moving.has(this);
            }
            /** Asked by the stack that holds it, so it has a place. */
            position() {
                return this.place().index;
            }
            active() {
                return this.props.activityState !== 0;
            }
            componentDidMount() {
                this.mounted = true;
                this.place()?.stack.join(this);
            }
            /** A screen that is gone is told nothing. */
            componentWillUnmount() {
                this.mounted = false;
                this.forget();
                this.place()?.stack.leave(this);
            }
            forget() {
                for (const timer of this.pending)
                    clearTimeout(timer);
                this.pending.clear();
                phone().running.moving.delete(this);
            }
            /** Later, never during the call: the phone answers from another thread. */
            later(ms, answer) {
                const timer = setTimeout(() => {
                    this.pending.delete(timer);
                    answer();
                }, ms);
                this.pending.add(timer);
            }
            /**
             * A stack right inside a screen that is itself on its way says nothing of its own: the
             * screen around it is told, and that reaches the stack's top screen.
             */
            own(event) {
                if (!this.place()?.stack.around()?.moving)
                    this.tell(event);
            }
            move(to, ms) {
                if (!this.mounted)
                    return;
                this.forget();
                phone().running.moving.add(this);
                this.later(0, () => this.own(to === 'in' ? 'onWillAppear' : 'onWillDisappear'));
                this.later(ms, () => {
                    phone().running.moving.delete(this);
                    this.own(to === 'in' ? 'onAppear' : 'onDisappear');
                });
            }
            tell(event) {
                if (!this.mounted)
                    return;
                const due = {
                    onWillAppear: !this.coming,
                    onAppear: !this.shown,
                    onWillDisappear: this.coming,
                    onDisappear: this.shown,
                }[event];
                if (!due)
                    return;
                if (event === 'onWillAppear' || event === 'onWillDisappear')
                    this.coming = event === 'onWillAppear';
                else
                    this.shown = event === 'onAppear';
                this.props[event]?.({
                    nativeEvent: {},
                    currentTarget: this,
                    target: this,
                    persist: () => { },
                });
                for (const stack of this.inside)
                    stack.top?.tell(event);
            }
            render() {
                // What is in a screen is not in the screen's stack: a tab's screen in it is no stack's.
                return createElement(PlaceInStack.Provider, { value: null }, createElement(ScreenAround.Provider, { value: this.place() ? this : null }, super.render()));
            }
        };
    };
    const stack = (name) => {
        const Base = standIn(name);
        return class StackOfScreens extends Base {
            static contextType = ScreenAround;
            top = null;
            screens = new Set();
            seen = new WeakSet();
            places = [];
            around() {
                return this.context;
            }
            join(one) {
                this.screens.add(one);
            }
            leave(one) {
                this.screens.delete(one);
            }
            componentDidMount() {
                this.around()?.inside.add(this);
                this.arrange();
            }
            componentDidUpdate() {
                this.arrange();
            }
            componentWillUnmount() {
                this.around()?.inside.delete(this);
            }
            /**
             * The stack shows the last of its screens it may show. When that is another one than
             * before, the one that was showing moves out and this one in, the leaving one told first.
             * A screen new to the stack says how it comes; back at one that was there, the one
             * leaving says how it goes.
             */
            arrange() {
                const before = this.top;
                const known = new Set([...this.screens].filter((one) => this.seen.has(one)));
                for (const one of this.screens)
                    this.seen.add(one);
                let top = null;
                for (const one of this.screens)
                    if (one.active() && (top === null || one.position() > top.position()))
                        top = one;
                if (top === before || top === null)
                    return;
                this.top = top;
                const ms = transitionMs(before === null ? null : (known.has(top) ? before : top).props);
                before?.move('out', ms);
                top.move('in', ms);
            }
            render() {
                const drawn = super.render();
                const placed = Children.map(this.props.children, (child, index) => {
                    this.places[index] ??= { stack: this, index };
                    return createElement(PlaceInStack.Provider, { value: this.places[index] }, child);
                });
                return cloneElement(drawn, undefined, placed);
            }
        };
    };
    const views = {
        RNSScreenStack: stack('RNSScreenStack'),
        RNSScreen: screen('RNSScreen'),
        // A screen presented as a modal is a view of its own on an iPhone.
        RNSModalScreen: screen('RNSModalScreen'),
    };
    return (name) => views[name] ?? standIn(name);
};
