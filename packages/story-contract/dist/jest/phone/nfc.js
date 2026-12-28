import { Buffer } from 'node:buffer';
import { phone, strict } from './phone';
/** A record of text as it is written on a card: its language, then the text. */
const record = (text) => ({
    tnf: 1,
    type: [...Buffer.from('T')],
    id: phone().platform === 'android' ? '' : [],
    payload: [2, ...Buffer.from('en'), ...text],
});
/** What a card gives the library. A damaged one breaks off in the middle of a letter. */
const written = (card) => {
    if (card === 'damaged')
        return { ndefMessage: [record([...Buffer.from('✓')].slice(0, 2))] };
    if (card.texts.length === 0)
        return {};
    return { ndefMessage: card.texts.map((text) => record([...Buffer.from(text)])) };
};
/**
 * The phone's NFC reader: the native module react-native-nfc-manager speaks to. The library
 * itself runs as it is, so its errors and how it reads a card's text are its own. The words
 * here are those of the library's native code: NfcManager.java and NfcErrorCodes.java on
 * Android, RNNfcManager.swift and RNNfcSessionDelegateProxy.swift on an iPhone.
 *
 * While an iPhone reads, its own sheet is over the app until the app ends the read or the person
 * taps its button, the only way out it has; Android shows nothing. Not simulated: an iPhone gives up by itself after a minute,
 * and tells the app of a sheet that closed, which this app does not listen for.
 */
export const nfcModule = () => {
    const android = () => phone().platform === 'android';
    /** An emitter of events tells its native module how many listen. */
    const nothing = () => { };
    let listening = false;
    let reading = null;
    /** The read is over, and an app still waiting for a card is told so. */
    const end = () => {
        const ended = reading;
        reading = null;
        const { dialogs } = phone().running;
        if (ended?.sheet && dialogs.includes(ended.sheet))
            dialogs.splice(dialogs.indexOf(ended.sheet), 1);
        ended?.waiting?.(android() ? 'cancelled' : 'NFCError:200');
    };
    const sheet = (message) => ({
        title: 'Ready to Scan',
        message,
        buttons: [{ text: 'Cancel', onPress: end }],
        cancelable: false,
    });
    return strict('NfcManager', {
        // The library asks which of these the phone tells it of by itself. None are simulated.
        onDiscoverTag: undefined,
        onDiscoverBackgroundTag: undefined,
        onSessionClosed: undefined,
        onStateChanged: undefined,
        addListener: nothing,
        removeListeners: nothing,
        isSupported: (_technology, answer) => answer(null, phone().nfc.present),
        isEnabled: (answer) => answer(null, phone().nfc.present),
        start: (answer) => {
            if (phone().nfc.present)
                answer(null);
            else
                answer(android() ? 'no nfc support' : 'Not support in this device');
        },
        hasTagEventRegistration: (answer) => answer(null, listening),
        registerTagEvent: (_options, answer) => {
            listening = true;
            answer(null);
        },
        unregisterTagEvent: (answer) => {
            listening = false;
            answer(null);
        },
        requestTechnology: ([technology], options, answer) => {
            if (reading) {
                answer(android() ? 'You can only issue one request at a time' : 'Duplicated registration');
                return;
            }
            const asked = {
                waiting: answer,
                card: null,
                sheet: android() ? null : sheet(options.alertMessage),
            };
            reading = asked;
            if (asked.sheet)
                phone().running.dialogs.push(asked.sheet);
            const { card } = phone().nfc;
            if (!card)
                return;
            asked.card = card;
            asked.waiting = null;
            answer(null, technology);
        },
        getTag: (_readNdef, answer) => {
            if (reading?.card)
                answer(null, written(reading.card));
            else
                answer(android() ? 'no tech request available' : 'No session available');
        },
        cancelTechnologyRequest: (answer) => {
            end();
            answer(null);
        },
    });
};
