import { jsx as _jsx } from "react/jsx-runtime";
// react-native-webview: a page inside the app, of a host a story does not reach.
import * as React from 'react';
import { Placeholder } from './placeholder.js';
export const WebView = React.forwardRef(function WebView({ style }, _ref) {
    return _jsx(Placeholder, { name: "web page", style: [{ flex: 1 }, style] });
});
export default WebView;
