import { jsx as _jsx } from "react/jsx-runtime";
import { View } from 'react-native-web';
/** The angle CSS gives the way from one point to the other; 0 is up, 90 to the right. */
const angleOf = (start, end) => (Math.atan2(end.y - start.y, end.x - start.x) * 180) / Math.PI + 90;
const TOP = { x: 0.5, y: 0 };
const BOTTOM = { x: 0.5, y: 1 };
export const LinearGradient = (props) => {
    const { colors, locations, start = TOP, end = BOTTOM, style, children, ...rest } = props;
    const stops = colors.map((color, at) => {
        const location = locations?.[at];
        return location === undefined ? color : `${color} ${location * 100}%`;
    });
    const backgroundImage = `linear-gradient(${angleOf(start, end)}deg,${stops.join(',')})`;
    return (_jsx(View, { ...rest, style: [style, { backgroundImage }], children: children }));
};
export default LinearGradient;
