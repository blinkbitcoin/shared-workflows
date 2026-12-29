import { jsx as _jsx } from "react/jsx-runtime";
// A native view nothing here draws: an empty box, named in the console, so that a missing
// stand-in can be found.
import * as React from 'react';
import { View } from 'react-native-web';
const met = new Set();
export const requireNativeComponent = (name) => React.forwardRef(function NativeView({ children, style, testID }, ref) {
    if (!met.has(name)) {
        met.add(name);
        // biome-ignore lint/suspicious/noConsole: the console is where a run in a browser reports
        console.info(`[web] native view with no web version: ${name}`); // oxlint-disable-line no-console
    }
    return (_jsx(View, { ref: ref, style: style, testID: testID, dataSet: { native: name }, children: children }));
});
export const codegenNativeComponent = requireNativeComponent;
export const codegenNativeCommands = ({ supportedCommands }) => Object.fromEntries(supportedCommands.map((command) => [command, () => { }]));
export default requireNativeComponent;
