import { jsx as _jsx } from "react/jsx-runtime";
import { View } from 'react-native-web';
export const BlurView = ({ blurAmount = 10, style, children }) => (_jsx(View, { style: [style, { backdropFilter: `blur(${blurAmount}px)` }], children: children }));
export const VibrancyView = BlurView;
