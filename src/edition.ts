/** The two versions of the game. Classic is the original; Hellfire is the loud one. */
export const EDITIONS = [
  {
    id: 'classic', label: 'Classic',
    kicker: 'A little unhinged. A lot of volleyball.',
    tagline: 'Three touches. First to 10. Try to stay in one piece.',
  },
  {
    id: 'hellfire', label: 'Hellfire',
    kicker: 'Same dolls. Higher stakes. More fire.',
    tagline: 'Long rallies pay double, then triple. Every point explodes.',
  },
] as const;

export type Edition = typeof EDITIONS[number]['id'];
export const EDITION_STORAGE_KEY = 'rackdoll-edition';
export const EDITION_PARAM = 'edition';

const known = (value: unknown): Edition | null => EDITIONS.find(edition => edition.id === value)?.id ?? null;
export const editionInfo = (id: Edition): typeof EDITIONS[number] => EDITIONS.find(edition => edition.id === id)!;

/** A link can ask for an edition; otherwise the last one played, and Classic to begin with. */
export function loadEdition(search = '', storage?: { getItem(key: string): string | null }): Edition {
  const linked = known(new URLSearchParams(search).get(EDITION_PARAM));
  if (linked) return linked;
  try { return known(storage?.getItem(EDITION_STORAGE_KEY)) ?? 'classic'; }
  catch { return 'classic'; }
}

export function saveEdition(edition: Edition, storage?: { setItem(key: string, value: string): void }): void {
  try { storage?.setItem(EDITION_STORAGE_KEY, edition); } catch { /* The choice still holds for this visit. */ }
}
