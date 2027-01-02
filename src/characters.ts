import type { PlayerId } from './sim/player';

export const CHARACTER_KEY = 'rackdoll-characters-v1';
export const NAME_LIMIT = 12;
export const players = [1, 2] as const;
export const models = ['sol', 'kai'] as const;
export const patterns = ['Solid', 'Stripes', 'Checkers', 'Stars'] as const;
export const markings = ['None', 'Streaks', 'Bolt', 'Star'] as const;
export const tattoos = ['None', 'Bat', 'Sun', 'Bolt'] as const;

export const skinTones = ['#ffdabd', '#edb289', '#d89160', '#c47749', '#a65b38', '#85432c', '#633123', '#45241f'];
export const hairColors = ['#201b24', '#5b3324', '#a0432a', '#d69343', '#f4d293', '#e7e2ee', '#ed5d96', '#7556ba'];
export const kitColors = ['#db213c', '#fa6227', '#ffbc28', '#8aca40', '#11b4b8', '#376bde', '#9455ed', '#f75ba5', '#f9f0df', '#272438'];

export interface Character {
  name: string;
  model: typeof models[number];
  head: 0 | 1 | 2;
  skin: string;
  hair: string;
  kit: string;
  trim: string;
  headwear: string;
  wrists: string;
  pattern: typeof patterns[number];
  paint: typeof markings[number];
  paintColor: string;
  tattoo: typeof tattoos[number];
}

export type Roster = Record<PlayerId, Character>;
export interface Wardrobe {
  roster: Roster;
  slots: (Character | null)[];
}

export function defaultCharacter(id: PlayerId): Character {
  const kit = kitColors[id === 1 ? 0 : 4];
  return {
    name: id === 1 ? 'Sol' : 'Kai', model: id === 1 ? 'sol' : 'kai', head: 0,
    skin: skinTones[3], hair: hairColors[id === 1 ? 1 : 3],
    kit, trim: kitColors[2], headwear: kit, wrists: kit,
    pattern: 'Solid', paint: 'None', paintColor: kitColors[8], tattoo: 'None',
  };
}

export function randomLook(current: Character): Character {
  const pick = <T>(values: readonly T[]) => values[Math.floor(Math.random() * values.length)];
  const kit = pick(kitColors), trim = pick(kitColors.filter(color => color !== kit));
  return {
    name: current.name, model: pick(models), head: pick([0, 1, 2] as const),
    skin: pick(skinTones), hair: pick(hairColors), kit, trim,
    headwear: pick([kit, trim]), wrists: pick([kit, trim]), pattern: pick(patterns),
    paint: pick(markings), paintColor: trim, tattoo: pick(tattoos),
  };
}

function readCharacter(value: unknown, id: PlayerId): Character {
  const fallback = defaultCharacter(id);
  if (!value || typeof value !== 'object') return fallback;
  const raw = value as Record<string, unknown>;
  const choice = <T>(options: readonly T[], key: keyof Character, otherwise: T): T =>
    options.find(option => option === raw[key]) ?? otherwise;
  const color = (key: keyof Character) => {
    const hex = raw[key];
    return typeof hex === 'string' && /^#[a-f0-9]{6}$/i.test(hex) ? hex.toLowerCase() : String(fallback[key]);
  };
  return {
    name: typeof raw.name === 'string' ? raw.name.trim().slice(0, NAME_LIMIT).trim() || fallback.name : fallback.name,
    model: choice(models, 'model', fallback.model), head: choice([0, 1, 2] as const, 'head', 0),
    skin: choice(skinTones, 'skin', fallback.skin), hair: color('hair'),
    kit: color('kit'), trim: color('trim'), headwear: color('headwear'), wrists: color('wrists'),
    pattern: choice(patterns, 'pattern', fallback.pattern), tattoo: choice(tattoos, 'tattoo', fallback.tattoo),
    paint: choice(markings, 'paint', fallback.paint), paintColor: color('paintColor'),
  };
}

export function loadWardrobe(storage?: Pick<Storage, 'getItem'>): Wardrobe {
  let saved: Wardrobe | undefined;
  try { saved = JSON.parse(storage?.getItem(CHARACTER_KEY) ?? 'null'); }
  catch { /* Missing or blocked storage starts a fresh local session. */ }
  return {
    roster: { 1: readCharacter(saved?.roster?.[1], 1), 2: readCharacter(saved?.roster?.[2], 2) },
    slots: Array.from({ length: 4 }, (_, i) => {
      const slot = saved?.slots?.[i];
      return slot && models.includes(slot.model) ? readCharacter(slot, 1) : null;
    }),
  };
}

export function saveWardrobe(data: Wardrobe, storage?: Pick<Storage, 'setItem'>): boolean {
  if (!storage) return false;
  try { storage.setItem(CHARACTER_KEY, JSON.stringify(data)); return true; }
  catch { return false; }
}
