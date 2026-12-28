import type React from 'react';
type Props = React.PropsWithChildren<Record<string, unknown>>;
export declare const plainView: (name: string) => {
    ({ children, ...props }: Props): React.JSX.Element;
    displayName: string;
};
/** A module whose every export is a plain view, such as an icon set. */
export declare const everyExportAView: (library: string) => Record<string, unknown>;
type CameraProps = Props & {
    scanBarcode?: boolean;
    scanThrottleDelay?: number;
    onReadCode?: (event: {
        nativeEvent: {
            codeStringValue: string;
            codeFormat: string;
        };
    }) => void;
};
/**
 * The camera: a view that gives the app the code held before it (phone().camera), time and
 * again for as long as it is there, as react-native-camera-kit does. Between two readings it
 * waits as long as the app asks (scanThrottleDelay); an app that does not say waits two
 * seconds on an iPhone (CameraView.swift) and not at all on Android, where every look counts
 * (Camera.android.tsx passes -1, and QRCodeAnalyzer.kt then lets each one through).
 */
declare const Camera: (props: CameraProps) => React.JSX.Element;
export declare const cameraKit: {
    __esModule: boolean;
    Camera: typeof Camera;
    CameraType: {
        Back: string;
        Front: string;
    };
};
/** The price chart: its frame without the drawing, and no finger on it. */
export declare const chart: {
    __esModule: boolean;
    CartesianChart: ({ children, }: {
        children: (args: {
            points: {
                y: unknown[];
            };
        }) => React.ReactNode;
    }) => React.JSX.Element;
    Line: () => null;
    useChartPressState: () => {
        state: {
            x: {
                position: number;
            };
            y: {
                y: {
                    value: {
                        value: number;
                    };
                    position: number;
                };
            };
        };
        isActive: boolean;
    };
};
/**
 * The map: a frame holding its markers, which a story finds by their labels. Moving the
 * camera and redrawing a marker change only the drawing, so they do nothing here.
 */
export declare const maps: () => {
    __esModule: boolean;
    default: any;
    Marker: any;
    Circle: {
        ({ children, ...props }: Props): React.JSX.Element;
        displayName: string;
    };
    Callout: {
        ({ children, ...props }: Props): React.JSX.Element;
        displayName: string;
    };
};
/**
 * A view, text, field or list as React Native's own Jest stand-in keeps it, with the one thing
 * only a phone adds: where it is. A phone lays a view out once it is mounted and tells it so
 * (onLayout), and answers when the app measures it. The stand-in does neither, so an app that
 * waits for either waits for ever.
 */
export declare const laidOut: (standIn: string) => {
    new (...args: never[]): {
        pending: Set<unknown>;
        /** Later, never during the call: the phone answers from another thread. */
        later(answer: () => void): void;
        componentDidMount(): void;
        /** A view that is gone is told nothing and answers nothing. */
        componentWillUnmount(): void;
        measure(answer: (...at: number[]) => void): void;
        measureInWindow(answer: (...at: number[]) => void): void;
        measureLayout(_relativeTo: unknown, answer: (...at: number[]) => void): void;
        context: unknown;
        setState<K extends never>(state: Pick<{}, K> | ((prevState: Readonly<{}>, props: Readonly<{
            onLayout?: (event: unknown) => void;
        }>) => Pick<{}, K> | {} | null) | {} | null, callback?: (() => void) | undefined): void;
        forceUpdate(callback?: (() => void) | undefined): void;
        render(): React.ReactNode;
        readonly props: Readonly<{
            onLayout?: (event: unknown) => void;
        }>;
        state: Readonly<{}>;
        shouldComponentUpdate?(nextProps: Readonly<{
            onLayout?: (event: unknown) => void;
        }>, nextState: Readonly<{}>, nextContext: any): boolean;
        componentDidCatch?(error: Error, errorInfo: React.ErrorInfo): void;
        getSnapshotBeforeUpdate?(prevProps: Readonly<{
            onLayout?: (event: unknown) => void;
        }>, prevState: Readonly<{}>): any;
        componentDidUpdate?(prevProps: Readonly<{
            onLayout?: (event: unknown) => void;
        }>, prevState: Readonly<{}>, snapshot?: any): void;
        componentWillMount?(): void;
        UNSAFE_componentWillMount?(): void;
        componentWillReceiveProps?(nextProps: Readonly<{
            onLayout?: (event: unknown) => void;
        }>, nextContext: any): void;
        UNSAFE_componentWillReceiveProps?(nextProps: Readonly<{
            onLayout?: (event: unknown) => void;
        }>, nextContext: any): void;
        componentWillUpdate?(nextProps: Readonly<{
            onLayout?: (event: unknown) => void;
        }>, nextState: Readonly<{}>, nextContext: any): void;
        UNSAFE_componentWillUpdate?(nextProps: Readonly<{
            onLayout?: (event: unknown) => void;
        }>, nextState: Readonly<{}>, nextContext: any): void;
    };
};
type FieldProps = {
    autoFocus?: boolean;
    editable?: boolean;
    onFocus?: (event: unknown) => void;
    onBlur?: (event: unknown) => void;
};
/**
 * A text field, with the one thing its Jest stand-in leaves out: the keyboard. A phone has one
 * keyboard, which types into one field at a time. A field takes it when it is tapped and when
 * the app asks (`autoFocus` as it appears, `focus()` later), unless it cannot be edited; it
 * gives it up when the app asks (`blur()`) or when it is gone. The phone tells the field that
 * lost it (onBlur) and the one that got it (onFocus). The stand-in's own `focus`, `blur` and
 * `isFocused` do nothing and answer nothing.
 */
export declare const textField: () => {
    new (...args: never[]): {
        tell(handler: 'onFocus' | 'onBlur'): void;
        componentDidMount(): void;
        /** A field that is gone has let go of the keyboard, and is told nothing. */
        componentWillUnmount(): void;
        focus(): void;
        blur(): void;
        isFocused(): boolean;
        context: unknown;
        setState<K extends never>(state: Pick<{}, K> | ((prevState: Readonly<{}>, props: Readonly<FieldProps>) => Pick<{}, K> | {} | null) | {} | null, callback?: (() => void) | undefined): void;
        forceUpdate(callback?: (() => void) | undefined): void;
        render(): React.ReactNode;
        readonly props: Readonly<FieldProps>;
        state: Readonly<{}>;
        shouldComponentUpdate?(nextProps: Readonly<FieldProps>, nextState: Readonly<{}>, nextContext: any): boolean;
        componentDidCatch?(error: Error, errorInfo: React.ErrorInfo): void;
        getSnapshotBeforeUpdate?(prevProps: Readonly<FieldProps>, prevState: Readonly<{}>): any;
        componentDidUpdate?(prevProps: Readonly<FieldProps>, prevState: Readonly<{}>, snapshot?: any): void;
        componentWillMount?(): void;
        UNSAFE_componentWillMount?(): void;
        componentWillReceiveProps?(nextProps: Readonly<FieldProps>, nextContext: any): void;
        UNSAFE_componentWillReceiveProps?(nextProps: Readonly<FieldProps>, nextContext: any): void;
        componentWillUpdate?(nextProps: Readonly<FieldProps>, nextState: Readonly<{}>, nextContext: any): void;
        UNSAFE_componentWillUpdate?(nextProps: Readonly<FieldProps>, nextState: Readonly<{}>, nextContext: any): void;
        later(answer: () => void): void;
    };
};
type WindowProps = {
    visible?: boolean;
    onShow?: (event: unknown) => void;
    onDismiss?: () => void;
};
/**
 * React Native's Modal: a window of its own over the app's. Its Jest stand-in keeps what it
 * holds; a phone also says when the window is up (onShow), and an iPhone when it is gone
 * (onDismiss, which Android never sends).
 */
export declare const modal: () => {
    new (...args: never[]): {
        mounted: boolean;
        tell(was: boolean): void;
        componentDidMount(): void;
        componentDidUpdate(before: WindowProps): void;
        componentWillUnmount(): void;
        context: unknown;
        setState<K extends never>(state: Pick<{}, K> | ((prevState: Readonly<{}>, props: Readonly<WindowProps>) => Pick<{}, K> | {} | null) | {} | null, callback?: (() => void) | undefined): void;
        forceUpdate(callback?: (() => void) | undefined): void;
        render(): React.ReactNode;
        readonly props: Readonly<WindowProps>;
        state: Readonly<{}>;
        shouldComponentUpdate?(nextProps: Readonly<WindowProps>, nextState: Readonly<{}>, nextContext: any): boolean;
        componentDidCatch?(error: Error, errorInfo: React.ErrorInfo): void;
        getSnapshotBeforeUpdate?(prevProps: Readonly<WindowProps>, prevState: Readonly<{}>): any;
        componentWillMount?(): void;
        UNSAFE_componentWillMount?(): void;
        componentWillReceiveProps?(nextProps: Readonly<WindowProps>, nextContext: any): void;
        UNSAFE_componentWillReceiveProps?(nextProps: Readonly<WindowProps>, nextContext: any): void;
        componentWillUpdate?(nextProps: Readonly<WindowProps>, nextState: Readonly<{}>, nextContext: any): void;
        UNSAFE_componentWillUpdate?(nextProps: Readonly<WindowProps>, nextState: Readonly<{}>, nextContext: any): void;
    };
};
/**
 * react-native-reanimated as it is, with one repair to how it runs under Jest. There it keeps
 * what an animation has made of a style beside each view that uses the style, but writes only
 * to the view that took the style last (`style.jestAnimatedValues.current = ...` in its
 * AnimatedComponent): the same fade on two views moves one and leaves the other where it
 * began. A phone moves every view the style is on, so here every one of them is written.
 */
export declare const animations: () => any;
export {};
