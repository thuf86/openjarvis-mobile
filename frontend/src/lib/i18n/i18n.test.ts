import { describe, expect, it } from 'vitest';
import { getLanguage, translate } from './index';
import ptBR from './pt-BR.json';

const dictionary: Record<string, string> = ptBR;
const sources = import.meta.glob<string>(
  ['../../**/*.{ts,tsx}', '!../../**/*.test.{ts,tsx}', '!./**'],
  { query: '?raw', import: 'default', eager: true },
);

/** First argument of every tx() call, including `tx(cond ? 'a' : 'b')`. */
function usedKeys(): Set<string> {
  const keys = new Set<string>();
  const literal = String.raw`'((?:[^'\\\n]|\\.)*)'`;
  const call = new RegExp(String.raw`\btx\(\s*(?:[^'()\n]*\?\s*${literal}\s*:\s*${literal}|${literal})`, 'g');
  for (const source of Object.values(sources)) {
    for (const match of source.matchAll(call)) {
      for (const raw of match.slice(1)) {
        if (raw !== undefined) keys.add(raw.replace(/\\n/g, '\n').replace(/\\(.)/g, '$1'));
      }
    }
  }
  return keys;
}

const placeholders = (text: string) => new Set(text.match(/\{\d+\}/g) ?? []);

describe('interface translation', () => {
  it('keeps the original English in tests', () => {
    expect(getLanguage()).toBe('en');
  });

  it('has a Portuguese entry for every string on screen, and no leftovers', () => {
    const used = usedKeys();
    expect(used.size).toBeGreaterThan(900);
    expect([...used].filter((key) => !(key in dictionary))).toEqual([]);
    expect(Object.keys(dictionary).filter((key) => !used.has(key))).toEqual([]);
  });

  it('never asks for a value the caller does not pass', () => {
    const broken = Object.entries(dictionary).filter(
      ([key, value]) => [...placeholders(value)].some((p) => !placeholders(key).has(p)),
    );
    expect(broken).toEqual([]);
  });

  it('substitutes values once and falls back to English', () => {
    expect(translate({ 'Hi {0}': 'Olá {0}' }, 'Hi {0}', ['{0}'])).toBe('Olá {0}');
    expect(translate({}, 'Hi {0}, {1}', ['a'])).toBe('Hi a, {1}');
    expect(translate({ x: '' }, 'x', [])).toBe('');
  });
});
