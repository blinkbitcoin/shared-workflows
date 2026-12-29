// react-native-share: the share sheet, which a story closes without choosing anything.
import { showShareSheet } from '../drawn/window.js';
import { phone } from './phone.js';
export default {
    open: async (options) => {
        phone.opened.push(`share:${JSON.stringify(options)}`);
        const { filename, title, subject, message } = options;
        await showShareSheet(message ?? filename ?? title ?? subject ?? 'File');
        if (options.failOnCancel !== false)
            throw new Error('User did not share');
        return { success: false, dismissedAction: true, message: 'CANCELED' };
    },
};
