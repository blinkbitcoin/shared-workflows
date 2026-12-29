import { jsx as _jsx } from "react/jsx-runtime";
import { Carousel as Drawn } from 'react-native-reanimated-carousel';
export * from 'react-native-reanimated-carousel';
export const Carousel = ({ style, ...props }) => (_jsx(Drawn, { ...props, style: [{ height: '100%' }, style] }));
