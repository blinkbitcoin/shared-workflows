// Android's toolbar, which the browser's non-native stack does not draw: 56 plus the safe area.
export const getDefaultHeaderHeight = (_layout, _modal, topInset) => 56 + topInset;
