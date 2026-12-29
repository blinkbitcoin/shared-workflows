import { phone } from './phone.js';
export default {
    getString: async () => phone.clipboard,
    setString: (t) => {
        phone.clipboard = t;
    },
    hasString: async () => phone.clipboard !== '',
};
