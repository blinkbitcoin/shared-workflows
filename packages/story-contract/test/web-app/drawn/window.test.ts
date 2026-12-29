/* The windows a phone draws over an app, and what opens them. */
import {
  dismissTopWindow,
  showAlert,
  showShareSheet,
  showWindow,
} from '../../../src/web-app/drawn/window.ts';
import browser from '../../../src/web-app/phone/in-app-browser.ts';
import { phone, storyPhone } from '../../../src/web-app/phone/phone.ts';
import share from '../../../src/web-app/phone/share.ts';

const windows = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')];
const buttons = () => [...document.querySelectorAll<HTMLElement>('[role="button"]')];
const texts = () => windows().map((window) => window.textContent);

beforeEach(() => {
  phone.opened.length = 0;
});
afterEach(() => expect(windows()).toEqual([]));

describe('an alert', () => {
  it('shows its texts and buttons, and the one pressed answers it', () => {
    const heard: string[] = [];
    showAlert('Delete?', 'For good', [
      { text: 'No' },
      { text: 'Yes', onPress: () => heard.push('yes') },
      {},
    ]);
    expect(texts()).toEqual(['Delete?For goodNoYesOK']);
    buttons()[1]?.click();
    expect(heard).toEqual(['yes']);
  });

  it('has one button when the app names none, and stays for Back', () => {
    showAlert('Hello');
    expect(dismissTopWindow()).toBe(true);
    expect(texts()).toEqual(['HelloOK']);
    buttons()[0]?.click();
  });

  it('has no more than Android’s three buttons, and none when the app gives none', () => {
    showAlert(
      'Which?',
      '',
      ['one', 'two', 'three', 'four'].map((text) => ({ text })),
    );
    expect(buttons().map((button) => button.textContent)).toEqual(['one', 'two', 'three']);
    buttons()[0]?.click();
    // A button without a text is not drawn, but for the last, which Android calls OK.
    showAlert('Which?', '', [{}, { text: '' }]);
    expect(buttons().map((button) => button.textContent)).toEqual(['OK']);
    buttons()[0]?.click();
    showAlert('Stay', '', [], { cancelable: true });
    expect(buttons()).toEqual([]);
    dismissTopWindow();
  });

  it('is closed by Back or a touch beside it when the app says it may be', () => {
    const onDismiss = jest.fn();
    showAlert('One', '', undefined, { cancelable: true, onDismiss });
    dismissTopWindow();
    showAlert('Two', '', undefined, { cancelable: true });
    windows()[0]?.querySelector<HTMLElement>('[dir="auto"]')?.click();
    expect(texts()).toEqual(['TwoOK']);
    windows()[0]?.click();
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

it('Back has no window to close when none is open, and one closed twice is closed', () => {
  expect(dismissTopWindow()).toBe(false);
  const close = showWindow({ onDismiss: null });
  close();
  close();
});

describe('the share sheet', () => {
  it('shows what is shared until Back', async () => {
    const shared = showShareSheet('a link');
    expect(texts()).toEqual(['Sharinga link']);
    dismissTopWindow();
    await shared;
  });

  it('is what the app shares with, and it is told that nobody was chosen', async () => {
    const refused = share.open({ message: 'hello' });
    dismissTopWindow();
    await expect(refused).rejects.toThrow('User did not share');
    const quiet = share.open({ failOnCancel: false });
    expect(texts()).toEqual(['SharingFile']);
    dismissTopWindow();
    expect((await quiet).dismissedAction).toBe(true);
    expect(phone.opened[0]).toBe('share:{"message":"hello"}');
  });

  it('names a file, a title or a subject when there is no message', async () => {
    const named = [{ filename: 'a.pdf' }, { title: 'Title' }, { subject: 'Subject' }];
    for (const options of named) {
      const shared = share.open({ ...options, failOnCancel: false });
      expect(texts()).toEqual([`Sharing${Object.values(options)[0]}`]);
      dismissTopWindow();
      await shared;
    }
  });
});

describe('the browser over the app', () => {
  it('puts the app behind it, and brings it back when it is closed', async () => {
    const heard: string[] = [];
    storyPhone.background = () => heard.push('behind');
    storyPhone.foreground = () => heard.push('back');
    expect(await browser.isAvailable()).toBe(true);
    const open = browser.open('https://a.example');
    expect(texts()).toEqual(['Browserhttps://a.exampleClose tab']);
    buttons()[0]?.click();
    expect((await open).type).toBe('cancel');
    expect([heard, phone.opened]).toEqual([['behind', 'back'], ['https://a.example']]);
  });

  it('is closed by the app too, and by nobody when it is not open', async () => {
    delete storyPhone.background;
    delete storyPhone.foreground;
    const open = browser.open('https://a.example');
    browser.close();
    expect(await open).toEqual({ type: 'dismiss' });
    browser.close();
  });
});
