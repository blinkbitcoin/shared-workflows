import { phone } from './phone.js';
const at = (ok) => ok({ coords: phone.location });
export default {
    setRNConfiguration: () => { },
    requestAuthorization: (ok) => ok?.(),
    getCurrentPosition: at,
    watchPosition: (ok) => {
        at(ok);
        return 1;
    },
    clearWatch: () => { },
    stopObserving: () => { },
};
