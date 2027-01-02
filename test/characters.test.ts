import { describe, expect, it } from 'vitest';
import {
  CHARACTER_KEY, defaultCharacter, loadWardrobe, NAME_LIMIT, randomLook, saveWardrobe,
} from '../src/characters';
import { facesAway } from '../src/render/beachArt';

describe('character editor', () => {
  it('starts with the original athletes and four empty slots', () => {
    const { roster, slots } = loadWardrobe();
    expect(roster[1]).toMatchObject({ name: 'Sol', model: 'sol', head: 0 });
    expect(roster[2]).toMatchObject({ name: 'Kai', model: 'kai', head: 0 });
    expect(slots).toEqual([null, null, null, null]);
    expect(facesAway(roster[1], 1)).toBe(false);
    expect(facesAway(roster[2], 2)).toBe(false);
    expect(facesAway(roster[1], 2)).toBe(true);
    expect(facesAway(roster[2], 1)).toBe(true);
  });

  it('round-trips both sides and independent copies of saved characters', () => {
    const store = new Map<string, string>();
    const data = loadWardrobe();
    data.roster[1] = {
      ...defaultCharacter(2), name: 'Storm', head: 2, hair: '#c9498a', skin: '#85432c',
      kit: '#ef0103', trim: '#05a4f0', headwear: '#112233', wrists: '#33ffaa', pattern: 'Checkers',
      paint: 'Streaks', paintColor: '#f0f0aa', tattoo: 'Sun',
    };
    data.roster[2] = { ...defaultCharacter(1), name: 'Ivy', head: 1 };
    data.slots[3] = data.roster[1];
    expect(saveWardrobe(data, { setItem: (key, value) => store.set(key, value) })).toBe(true);
    expect([...store.keys()]).toEqual([CHARACTER_KEY]);
    const loaded = loadWardrobe({ getItem: key => store.get(key) ?? null });
    expect(loaded).toEqual(data);
    expect(loaded.slots[3]).not.toBe(loaded.roster[1]);
  });

  it('keeps valid settings when one saved value or slot is invalid', () => {
    const result = loadWardrobe({ getItem: () => JSON.stringify({
      roster: {
        1: { name: '   ', model: 'bad', head: 4, skin: '#abcdef', hair: 'red', kit: '#11FfAA', paint: 'Star' },
        2: { name: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', pattern: 5, trim: 'url(#bad)' },
      },
      slots: [false, { model: 'kai', name: '  Night  ' }, 123, [], { model: 'sol' }],
    }) });
    expect(result.roster[1]).toEqual({ ...defaultCharacter(1), kit: '#11ffaa', paint: 'Star' });
    expect(result.roster[2]).toEqual({ ...defaultCharacter(2), name: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.slice(0, NAME_LIMIT) });
    expect(result.slots).toEqual([null, expect.objectContaining({ name: 'Night' }), null, null]);
  });

  it('supports in-memory editing if storage is blocked or broken', () => {
    const unavailable = () => { throw new Error('Storage disabled'); };
    const data = loadWardrobe({ getItem: unavailable });
    expect(data).toEqual(loadWardrobe({ getItem: () => '{junk' }));
    expect(saveWardrobe(data)).toBe(false);
    expect(saveWardrobe(data, { setItem: unavailable })).toBe(false);
  });

  it('randomizes appearance without changing the name or mutating the original', () => {
    const current = { ...defaultCharacter(1), name: 'Player' };
    const next = randomLook(current);
    expect(next.name).toBe('Player');
    expect(next.trim).not.toEqual(next.kit);
    expect(current).toEqual({ ...defaultCharacter(1), name: 'Player' });
    expect(loadWardrobe({ getItem: () => JSON.stringify({ roster: { 1: next } }) }).roster[1]).toEqual(next);
  });
});
