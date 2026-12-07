import { describe, test, expect } from 'vitest';
import ts from 'typescript';
import { EN } from '../src/i18n/en';
import { tl, setLang } from '../src/i18n';

// every tl() text in the sources, as the key the dictionary uses
function sourceKeys(): { keys: Map<string, string>; dynamic: string[] } {
  const keys = new Map<string, string>();
  const dynamic: string[] = [];
  const files = import.meta.glob('../src/**/*.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
  expect(Object.keys(files).length).toBeGreaterThan(50);
  for (const [file, text] of Object.entries(files)) {
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    const at = (n: ts.Node) => `${file}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
    const visit = (n: ts.Node) => {
      if (ts.isTaggedTemplateExpression(n) && n.tag.getText() === 'tl') {
        const tp = n.template;
        let k = ts.isNoSubstitutionTemplateLiteral(tp) ? tp.text : tp.head.text;
        if (ts.isTemplateExpression(tp)) tp.templateSpans.forEach((s, i) => (k += `{${i}}` + s.literal.text));
        keys.set(k, at(n));
      } else if (ts.isCallExpression(n) && n.expression.getText() === 'tl') {
        const a = n.arguments[0];
        if (a && (ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a))) keys.set(a.text, at(n));
        else dynamic.push(at(n));
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return { keys, dynamic };
}

describe('English texts', () => {
  const { keys, dynamic } = sourceKeys();
  test('every German text in the code has an English version', () => {
    const missing = [...keys].filter(([k]) => !(k in EN)).map(([k, at]) => `${at}  ${k.slice(0, 90)}`);
    expect(missing).toEqual([]);
    expect(dynamic).toEqual([]);
  });
  test('the dictionary has no leftovers', () => {
    expect(Object.keys(EN).filter((k) => !keys.has(k))).toEqual([]);
  });
  test('placeholders match', () => {
    const ph = (s: string) => (s.match(/\{\d+\}/g) ?? []).sort().join();
    expect(Object.entries(EN).filter(([k, v]) => ph(k) !== ph(v)).map(([k]) => k)).toEqual([]);
  });
  test('tl() in both languages, tagged and plain', () => {
    setLang('en');
    expect(tl('Leiterbreite')).toBe('Trace width');
    expect(tl`Schritt ${3}: ${'W'} = ${'0.2 mm'} → ${'50'} Ω`).toBe('Step 3: W = 0.2 mm → 50 Ω');
    expect(tl('kein solcher Text')).toBe('kein solcher Text');
    setLang('de');
    expect(tl('Leiterbreite')).toBe('Leiterbreite');
    expect(tl`Schritt ${3}: ${'W'} = ${'0.2 mm'} → ${'50'} Ω`).toBe('Schritt 3: W = 0.2 mm → 50 Ω');
  });
});
