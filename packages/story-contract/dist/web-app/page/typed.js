// What Android's number keyboards let into a field: a letter typed at one goes nowhere.
const ALLOWED = {
    'number-pad': /^\d*$/,
    numeric: /^[\d.,-]*$/,
    'decimal-pad': /^[\d.,]*$/,
    'phone-pad': /^[\d+*#().,\-/ N;]*$/,
};
/** The keyboard React Native takes for each `inputMode`, which goes before `keyboardType`. */
const BY_MODE = {
    decimal: 'decimal-pad',
    numeric: 'number-pad',
    tel: 'phone-pad',
};
export const keyboardOf = (inputMode, keyboardType) => inputMode === undefined ? keyboardType : BY_MODE[inputMode];
/** Whether a field with this keyboard takes what is typed. */
export const takes = (keyboardType, typed) => ALLOWED[keyboardType ?? '']?.test(typed ?? '') ?? true;
