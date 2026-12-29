// How a style becomes the browser's own. react-native-web reads `flex: 0` as the browser does,
// a box that starts from no width and does not grow; on a phone it is as large as its content.
// And Android's system font has names a browser does not know.
import toBrowser from 'react-native-web/dist/exports/StyleSheet/compiler/createReactDOMStyle.js';
/** Android's names for its system font, whose weights a browser takes from `fontWeight`. */
const SYSTEM_FONT = /^sans-serif(-light|-thin|-medium|-condensed)?$/;
const onAPhone = (style) => ({
    ...style,
    ...(style.flex === 0 ? { flex: '0 0 auto' } : {}),
    ...(SYSTEM_FONT.test(String(style.fontFamily)) ? { fontFamily: 'Roboto' } : {}),
});
export default (style, isInline) => toBrowser(onAPhone(style), isInline);
