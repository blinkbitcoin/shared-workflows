// What Android's number keyboards let into a field: a letter typed at one goes nowhere.
const ALLOWED = {
    'number-pad': /^\d*$/,
    numeric: /^[\d.,-]*$/,
    'decimal-pad': /^[\d.,]*$/,
    'phone-pad': /^[\d+*#().,\-/ N;]*$/,
};
/** Whether a field with this keyboard takes what is typed. */
export const takes = (keyboardType, typed) => ALLOWED[keyboardType ?? '']?.test(typed ?? '') ?? true;
