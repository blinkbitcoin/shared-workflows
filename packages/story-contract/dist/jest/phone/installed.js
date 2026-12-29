/** Whether the app has this library: the phone stands in for many, and an app has some of them. */
export const installed = (name) => {
    try {
        require.resolve(name);
        return true;
    }
    catch {
        return false;
    }
};
