it('are the page’s last word on touches, and on a text that shares its room', () => {
  require('../../../src/web-app/page/rules.ts');
  const rules = [...document.querySelectorAll('style')].at(-1)?.textContent?.split('\n') ?? [];
  expect(rules).toHaveLength(4);
  // Each class three times, to weigh more than react-native-web's own.
  const [, name] = /^\.([\w-]+)/.exec(rules[0] ?? '') ?? [];
  expect(rules[0]).toMatch(/^(\.[\w-]+)+ \*\{pointer-events:none!important\}$/);
  expect(rules[0]?.split(`.${name}`)).toHaveLength(4);
  expect(rules[2]).toMatch(/^\[dir="auto"\]\..*\{min-height:min-content\}$/);
  expect(rules[3]).toContain('[style*="flex: 1 1 0%"]');
});
