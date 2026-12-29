import { jsxs as _jsxs } from "react/jsx-runtime";
import { Text, View } from 'react-native-web';
export const Placeholder = ({ name, style, children, }) => (_jsxs(View, { dataSet: { placeholder: name }, style: [
        { backgroundColor: '#c9c9d6', alignItems: 'center', justifyContent: 'center', minHeight: 80 },
        style,
    ], children: [_jsxs(Text, { style: { color: '#445' }, children: [name, " (not drawn in a browser)"] }), children] }));
