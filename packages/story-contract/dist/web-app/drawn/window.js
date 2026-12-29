const open = [];
const element = (style, text = '') => {
    const made = document.createElement('div');
    made.textContent = text;
    if (text)
        made.setAttribute('dir', 'auto');
    Object.assign(made.style, style);
    return made;
};
const css = (style) => style;
const SHADE = css({
    position: 'fixed',
    inset: '0',
    zIndex: '99998',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    background: 'rgba(0,0,0,.5)',
    font: '16px Roboto,sans-serif',
});
const CARD = css({
    width: '300px',
    background: '#fff',
    borderRadius: '28px',
    padding: '24px',
    color: '#1b1b21',
});
const TITLE = css({ fontSize: '24px', marginBottom: '16px' });
const MESSAGE = css({
    fontSize: '14px',
    lineHeight: '20px',
    color: '#45464f',
    overflowWrap: 'anywhere',
});
const ROW = css({ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '24px' });
const BUTTON = css({ padding: '10px 12px', color: '#4a5c92', cursor: 'pointer', fontSize: '14px' });
const buttonOf = ({ text, onPress }, close) => {
    const button = element(BUTTON, text);
    button.setAttribute('role', 'button');
    button.addEventListener('click', () => {
        close();
        onPress?.();
    });
    return button;
};
/** Shows a window; what it returns takes it away without an answer. */
export const showWindow = (window) => {
    const shade = element(SHADE);
    shade.setAttribute('role', 'dialog');
    shade.setAttribute('aria-modal', 'true');
    const shown = {
        ...window,
        close: () => {
            shade.remove();
            const at = open.indexOf(shown);
            if (at >= 0)
                open.splice(at, 1);
        },
    };
    const card = element(CARD);
    if (window.title)
        card.append(element(TITLE, window.title));
    if (window.message)
        card.append(element(MESSAGE, window.message));
    const row = element(ROW);
    row.append(...(window.buttons ?? []).map((button) => buttonOf(button, shown.close)));
    card.append(row);
    shade.append(card);
    shade.addEventListener('click', (event) => {
        if (event.target === shade)
            dismissTopWindow();
    });
    document.body.append(shade);
    open.push(shown);
    return shown.close;
};
/** What Back does while a window is up; false when none is. */
export const dismissTopWindow = () => {
    const top = open.at(-1);
    if (top === undefined)
        return false;
    if (top.onDismiss !== null) {
        top.close();
        top.onDismiss();
    }
    return true;
};
/** At most three, as many as Android has room for; the last is OK when it has no text. */
const buttonsOf = (given = [{}]) => {
    const [last, ...others] = given.slice(0, 3).reverse();
    const named = others.reverse().flatMap(({ text, onPress }) => (text ? [{ text, onPress }] : []));
    return last ? [...named, { text: last.text || 'OK', onPress: last.onPress }] : named;
};
/** React Native's Alert.alert, as Android draws it: Back closes it only when the app says so. */
export const showAlert = (title, message, buttons, { cancelable = false, onDismiss } = {}) => {
    showWindow({
        title,
        message,
        buttons: buttonsOf(buttons),
        onDismiss: cancelable ? () => onDismiss?.() : null,
    });
};
/** Android's share sheet: it shows what is shared and stays until Back. */
export const showShareSheet = (what) => new Promise((done) => {
    showWindow({ title: 'Sharing', message: what, onDismiss: done });
});
