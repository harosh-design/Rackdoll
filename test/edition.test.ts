import { describe, expect, it } from 'vitest';
import { EDITION_STORAGE_KEY, loadEdition, saveEdition } from '../src/edition';

const storage = (value: string | null) => {
  const values = new Map<string, string>(value === null ? [] : [[EDITION_STORAGE_KEY, value]]);
  return { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, v: string) => { values.set(key, v); } };
};

describe('choosing a version', () => {
  it('starts in Classic and remembers the last choice', () => {
    const memory = storage(null);
    expect(loadEdition('', memory)).toBe('classic');
    saveEdition('hellfire', memory);
    expect(loadEdition('', memory)).toBe('hellfire');
  });

  it('lets a link win over the remembered choice', () => {
    expect(loadEdition('?edition=classic', storage('hellfire'))).toBe('classic');
    expect(loadEdition('?edition=hellfire', storage(null))).toBe('hellfire');
  });

  it('ignores unknown values and blocked storage', () => {
    expect(loadEdition('?edition=toString', storage('disco'))).toBe('classic');
    const blocked = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    expect(loadEdition('', blocked)).toBe('classic');
    expect(() => saveEdition('hellfire', blocked)).not.toThrow();
  });
});
