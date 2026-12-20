/*
 * Android animations off for the run, then back as they were: a screen still animating is
 * the commonest reason a flow taps or checks too early. A device adb cannot reach is left as
 * it is; the run then says so itself.
 */
const SCALES = ['window_animation_scale', 'transition_animation_scale', 'animator_duration_scale'];
export const adbDevicePreparer = (runner, device) => {
    const adb = (...args) => runner.run('adb', [...(device === null ? [] : ['-s', device]), 'shell', 'settings', ...args]);
    const set = async (values) => {
        for (const [index, scale] of SCALES.entries())
            await adb('put', 'global', scale, String(values[index]));
    };
    return {
        prepare: async () => {
            const before = await Promise.all(SCALES.map((scale) => adb('get', 'global', scale)));
            if (before.some((result) => result.code !== 0))
                return async () => { };
            // A scale never set reads "null": put back as Android's default, 1.
            const values = before.map(({ stdout }) => /^[\d.]+$/.test(stdout.trim()) ? stdout.trim() : '1');
            await set(SCALES.map(() => '0'));
            return () => set(values);
        },
    };
};
