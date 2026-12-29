import { jsx as _jsx } from "react/jsx-runtime";
import { useEffect, useRef } from 'react';
import { View } from 'react-native';
import { permitted, phone, strict } from './phone';
export const plainView = (name) => {
    const Plain = ({ children, ...props }) => _jsx(View, { ...props, children: children });
    Plain.displayName = name;
    return Plain;
};
/**
 * A view made of named parts, as a library offers `Sheet.Header` beside `Sheet`: every part
 * is a view too. A part's name starts with a capital, which nothing React reads of a view does.
 * A capital is also how a library names what makes things (`Skia.Path.Make()`). React draws a
 * view without saying whose it is, and an app calls such a maker as a method: that fails.
 */
const viewWithParts = (name) => new Proxy(plainView(name), {
    get: (target, part, receiver) => {
        if (typeof part !== 'string' || part in target || !/^[A-Z]/.test(part))
            return Reflect.get(target, part, receiver);
        Object.assign(target, { [part]: viewWithParts(`${name}.${part}`) });
        return target[part];
    },
    apply: (target, owner, [props]) => {
        if (owner !== undefined)
            throw new Error(`virtual phone: ${name}() is not simulated`);
        return target(props);
    },
});
/**
 * A module whose every export is a plain view, such as an icon set. A view's name starts with a
 * capital; a function or a hook of the library is only there when it is given here, and so is
 * the library's default export: the name of the view that is it (`main`).
 */
export const everyExportAView = (library, { main, ...members } = {}) => {
    const made = { __esModule: true, ...members };
    const known = strict(library, made);
    return new Proxy(made, {
        get: (target, asked, receiver) => {
            const name = asked === 'default' && main ? main : asked;
            if (typeof name !== 'string' || name in target || !/^[A-Z]/.test(name))
                return Reflect.get(known, name, receiver);
            target[name] = viewWithParts(`${library}.${name}`);
            return target[name];
        },
    });
};
/** react-native-skia's point: one number stands for both of its places. */
export const vec = (x = 0, y = x) => ({ x, y });
/** The gradient is the library's default export and its named one, and an app imports either. */
export const gradient = () => {
    const LinearGradient = plainView('LinearGradient');
    return strict('react-native-linear-gradient', {
        __esModule: true,
        default: LinearGradient,
        LinearGradient,
    });
};
/** How often the camera looks for a code, and how soon after it opens. */
const LOOK_MS = 100;
const FIRST_LOOK_MS = 10;
/**
 * The camera: a view that gives the app the code held before it (phone().camera), time and
 * again for as long as it is there, as react-native-camera-kit does. Between two readings it
 * waits as long as the app asks (scanThrottleDelay); an app that does not say waits two
 * seconds on either phone (CameraView.swift, and setScanThrottleDelay in CKCamera.kt). An app
 * the person refused the camera sees nothing through it.
 */
const PAUSE_MS = 2000;
const Camera = (props) => {
    const latest = useRef(props);
    useEffect(() => {
        latest.current = props;
    });
    useEffect(() => {
        let lastRead = Number.NEGATIVE_INFINITY;
        const look = () => {
            const { scanBarcode, onReadCode, scanThrottleDelay = -1 } = latest.current;
            if (!scanBarcode || !onReadCode)
                return;
            if (!permitted(`${phone().platform}.permission.CAMERA`))
                return;
            const pause = scanThrottleDelay < 0 ? PAUSE_MS : scanThrottleDelay;
            const code = phone().camera.sees();
            if (code === null || Date.now() - lastRead < pause)
                return;
            lastRead = Date.now();
            onReadCode({ nativeEvent: { codeStringValue: code, codeFormat: 'qr' } });
        };
        const first = setTimeout(look, FIRST_LOOK_MS);
        const others = setInterval(look, LOOK_MS);
        return () => {
            clearTimeout(first);
            clearInterval(others);
        };
    }, []);
    const { children, ...rest } = props;
    return _jsx(View, { ...rest, children: children });
};
export const cameraKit = strict('react-native-camera-kit', {
    __esModule: true,
    /** The library's native module, none of which is simulated. */
    default: strict('CameraKit', {}),
    Camera,
    CameraType: { Back: 'back', Front: 'front' },
    Orientation: { PORTRAIT: 0, LANDSCAPE_LEFT: 1, PORTRAIT_UPSIDE_DOWN: 2, LANDSCAPE_RIGHT: 3 },
});
/** The price chart: its frame without the drawing, and no finger on it. */
export const chart = strict('victory-native', {
    __esModule: true,
    CartesianChart: ({ children, }) => _jsx(View, { testID: "cartesian-chart", children: children({ points: { y: [] } }) }),
    Line: () => null,
    useChartPressState: () => ({
        state: { x: { position: 0 }, y: { y: { value: { value: 0 }, position: 0 } } },
        isActive: false,
    }),
});
/**
 * The map: a frame holding its markers, which a story finds by their labels. Moving the
 * camera and redrawing a marker change only the drawing, so they do nothing here.
 */
export const maps = () => {
    const { forwardRef, useImperativeHandle } = jest.requireActual('react');
    const moving = (name, methods) => {
        const Moving = forwardRef(({ children, ...props }, ref) => {
            useImperativeHandle(ref, () => strict(name, methods));
            return _jsx(View, { ...props, children: children });
        });
        Moving.displayName = name;
        return Moving;
    };
    return strict('react-native-maps', {
        __esModule: true,
        // Whose map it is: Google's, or the phone's own.
        PROVIDER_GOOGLE: 'google',
        PROVIDER_DEFAULT: undefined,
        default: moving('MapView', { animateToRegion: () => { }, animateCamera: () => { } }),
        Marker: moving('Marker', { redraw: () => { }, showCallout: () => { }, hideCallout: () => { } }),
        Circle: plainView('Circle'),
        Callout: plainView('Callout'),
    });
};
/** Nothing is laid out on the virtual phone, so every view fills its window. */
const frame = () => {
    const { width, height } = jest.requireActual('react-native').Dimensions.get('window');
    return { x: 0, y: 0, width, height };
};
/**
 * A view, text, field or list as React Native's own Jest stand-in keeps it, with the one thing
 * only a phone adds: where it is. A phone lays a view out once it is mounted and tells it so
 * (onLayout), and answers when the app measures it. The stand-in does neither, so an app that
 * waits for either waits for ever.
 */
export const laidOut = (standIn) => {
    const Base = jest.requireActual(standIn).default;
    return class LaidOut extends Base {
        pending = new Set();
        /** Later, never during the call: the phone answers from another thread. */
        later(answer) {
            const timer = setTimeout(() => {
                this.pending.delete(timer);
                answer();
            }, 0);
            this.pending.add(timer);
        }
        componentDidMount() {
            this.later(() => this.props.onLayout?.({
                nativeEvent: { layout: frame(), target: this },
                currentTarget: this,
                target: this,
                persist: () => { },
            }));
        }
        /** A view that is gone is told nothing and answers nothing. */
        componentWillUnmount() {
            for (const timer of this.pending)
                clearTimeout(timer);
            this.pending.clear();
        }
        measure(answer) {
            const { x, y, width, height } = frame();
            this.later(() => answer(x, y, width, height, x, y));
        }
        measureInWindow(answer) {
            const { x, y, width, height } = frame();
            this.later(() => answer(x, y, width, height));
        }
        measureLayout(_relativeTo, answer) {
            const { x, y, width, height } = frame();
            this.later(() => answer(x, y, width, height));
        }
    };
};
/**
 * A text field, with the one thing its Jest stand-in leaves out: the keyboard. A phone has one
 * keyboard, which types into one field at a time. A field takes it when it is tapped and when
 * the app asks (`autoFocus` as it appears, `focus()` later), unless it cannot be edited; it
 * gives it up when the app asks (`blur()`) or when it is gone. The phone tells the field that
 * lost it (onBlur) and the one that got it (onFocus). The stand-in's own `focus`, `blur` and
 * `isFocused` do nothing and answer nothing.
 */
export const textField = () => {
    const Base = laidOut('@react-native/jest-preset/jest/mocks/TextInput');
    return class Field extends Base {
        tell(handler) {
            this.later(() => this.props[handler]?.({
                nativeEvent: { target: 0 },
                currentTarget: this,
                target: this,
                persist: () => { },
            }));
        }
        componentDidMount() {
            super.componentDidMount();
            if (this.props.autoFocus === true)
                this.focus();
        }
        /** A field that is gone has let go of the keyboard, and is told nothing. */
        componentWillUnmount() {
            const { keyboard } = phone().running;
            if (keyboard.field === this) {
                keyboard.field = null;
                keyboard.moves += 1;
            }
            super.componentWillUnmount();
        }
        focus() {
            const { keyboard } = phone().running;
            if (keyboard.field === this || this.props.editable === false)
                return;
            const before = keyboard.field;
            keyboard.field = this;
            keyboard.moves += 1;
            before?.tell('onBlur');
            this.tell('onFocus');
        }
        blur() {
            const { keyboard } = phone().running;
            if (keyboard.field !== this)
                return;
            keyboard.field = null;
            keyboard.moves += 1;
            this.tell('onBlur');
        }
        isFocused() {
            return phone().running.keyboard.field === this;
        }
    };
};
/**
 * React Native's Modal: a window of its own over the app's. Its Jest stand-in keeps what it
 * holds; a phone also says when the window is up (onShow), and an iPhone when it is gone
 * (onDismiss, which Android never sends).
 */
export const modal = () => {
    const Base = jest.requireActual('@react-native/jest-preset/jest/mocks/Modal').default;
    const isUp = (props) => props.visible !== false;
    return class Window extends Base {
        mounted = false;
        tell(was) {
            const is = isUp(this.props);
            if (is === was)
                return;
            setTimeout(() => {
                if (!this.mounted || isUp(this.props) !== is)
                    return;
                if (is)
                    this.props.onShow?.({ nativeEvent: {} });
                else if (jest.requireActual('react-native').Platform.OS === 'ios')
                    this.props.onDismiss?.();
            }, 0);
        }
        componentDidMount() {
            this.mounted = true;
            this.tell(false);
        }
        componentDidUpdate(before) {
            this.tell(isUp(before));
        }
        componentWillUnmount() {
            this.mounted = false;
        }
    };
};
/**
 * react-native-reanimated as it is, with one repair to how it runs under Jest. There it keeps
 * what an animation has made of a style beside each view that uses the style, but writes only
 * to the view that took the style last (`style.jestAnimatedValues.current = ...` in its
 * AnimatedComponent): the same fade on two views moves one and leaves the other where it
 * began. A phone moves every view the style is on, so here every one of them is written.
 */
export const animations = () => {
    const real = jest.requireActual('react-native-reanimated');
    const onEveryView = (handle) => {
        const kept = handle.jestAnimatedValues;
        if (kept.holders)
            return handle;
        const holders = [];
        let latest = kept.current;
        Object.defineProperty(kept, 'holders', { value: holders });
        Object.defineProperty(kept, 'current', {
            get: () => ({
                get value() {
                    return latest.value;
                },
                set value(next) {
                    for (const holder of holders)
                        holder.value = next;
                    latest.value = next;
                },
            }),
            set: (holder) => {
                latest = holder;
                if (!holders.includes(holder))
                    holders.push(holder);
            },
        });
        return handle;
    };
    return {
        ...real,
        __esModule: true,
        default: real.default,
        useAnimatedStyle: (...asked) => onEveryView(real.useAnimatedStyle(...asked)),
    };
};
