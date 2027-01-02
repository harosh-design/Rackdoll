import '@fontsource-variable/sofia-sans-extra-condensed';
import '../styles/characterEditor.css';
import {
  defaultCharacter, loadWardrobe, players, randomLook, saveWardrobe,
  type Character, type Roster, type Wardrobe,
} from '../characters';
import type { PlayerId } from '../sim/player';
import { equipCharacters, loadBeachArt } from '../render/beachArt';
import { dress, hasExtraHeads } from '../render/characterArt';
import { drawCourtPreview, paintPreview } from '../render/characterPreview';
import { editorTemplate } from './characterEditorTemplate';

function showRoster(roster: Roster) {
  const atlases = equipCharacters(roster);
  for (const id of players) {
    const look = roster[id];
    const card = document.querySelector<HTMLElement>('.lobby-player-' + id)!;
    const heading = card.querySelector('h2')!;
    heading.textContent = look.name;
    heading.style.setProperty('--characters', String(look.name.length));
    const portrait = dress(look, 'portrait');
    if (portrait) paintPreview(card.querySelector('canvas')!, portrait, look, id);
    const atlas = atlases.get(id);
    if (atlas) document.querySelectorAll<HTMLCanvasElement>(`[data-face="${id}"]`).forEach(canvas =>
      paintPreview(canvas, atlas, look, id, true));
  }
}

interface Snapshot { data: Wardrobe; side: PlayerId }

/** One draft covers both sides and the locker. Only Save publishes it to the game. */
export function wireCharacterEditor(storage: Pick<Storage, 'getItem' | 'setItem'> | undefined, notify: (message: string) => void) {
  const dialog = document.querySelector<HTMLDialogElement>('#character-editor')!;
  dialog.innerHTML = editorTemplate;
  const find = <T extends HTMLElement = HTMLElement>(s: string) => dialog.querySelector<T>(s)!;
  const buttons = (s: string) => dialog.querySelectorAll<HTMLButtonElement>(s);
  const name = find<HTMLInputElement>('#ce-name');
  const portrait = find<HTMLCanvasElement>('#ce-portrait');
  const court = find<HTMLCanvasElement>('#ce-court');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  const undo: Snapshot[] = [], redo: Snapshot[] = [];
  let saved = loadWardrobe(storage);
  let draft = saved;
  let side: PlayerId = 1;
  let tab = 'athlete', view = 'portrait';
  let animation = 0, pending = 0;
  let ready = false;
  const active = () => draft.roster[side];

  void loadBeachArt().then(() => {
    ready = true;
    showRoster(saved.roster);
    if (dialog.open) { syncHeads(); preview(); }
  });

  function preview(look = active()) {
    cancelAnimationFrame(animation);
    cancelAnimationFrame(pending);
    if (!ready) return;
    pending = requestAnimationFrame(() => {
      if (!dialog.open) return;
      const onCourt = view === 'court';
      const image = dress(look, onCourt ? 'atlas' : 'portrait');
      if (!image) return;
      portrait.hidden = onCourt;
      court.hidden = !onCourt;
      dialog.dataset.view = view;
      if (!onCourt) {
        paintPreview(portrait, image, look, side);
        return;
      }
      const animate = (time: number) => {
        drawCourtPreview(court, look, side, image, reduced.matches ? 0 : time / 1000);
        if (!reduced.matches) animation = requestAnimationFrame(animate);
      };
      animate(performance.now());
    });
  }

  reduced.addEventListener('change', () => {
    if (dialog.open && view === 'court') preview();
  });

  let headPreviewKey = '';
  function syncHeads() {
    const current = active();
    const { model, skin, hair, headwear, paint, paintColor } = current;
    const key = [side, model, skin, hair, headwear, paint, paintColor, ready].join('/');
    if (key === headPreviewKey) return;
    headPreviewKey = key;
    const names = model === 'sol' ? ['Visor', 'High puff', 'Bob'] : ['Shades', 'Fade', 'Top knot'];
    for (const button of buttons('[data-field="head"]')) {
      const head = Number(button.dataset.pick) as Character['head'];
      button.querySelector('span')!.textContent = names[head];
      button.disabled = !!head && !hasExtraHeads();
      if (!ready || button.disabled) continue;
      const look = { ...current, head };
      const sheet = dress(look, 'face');
      if (sheet) paintPreview(button.querySelector('canvas')!, sheet, look, side, true);
    }
  }

  function syncSlots() {
    draft.slots.forEach((slot, i) => {
      const button = find(`[data-slot="${i}"]`), canvas = button.querySelector('canvas')!;
      button.querySelector('span')!.textContent = slot?.name ?? 'Save here';
      button.setAttribute('aria-label', slot ? 'Use ' + slot.name : 'Save to slot ' + (i + 1));
      button.querySelector('svg')!.style.display = slot ? 'none' : '';
      canvas.hidden = find(`[data-remove="${i}"]`).hidden = !slot;
      button.style.setProperty('--uniform', slot ? `linear-gradient(105deg, ${slot.kit} 76%, ${slot.trim} 76%)` : 'none');
      if (!slot) return;
      const sheet = dress(slot, 'face');
      if (sheet) paintPreview(canvas, sheet, slot, side, true);
    });
  }

  function nameplate(value: string) {
    const title = find('#ce-nameplate');
    title.textContent = value;
    title.style.setProperty('--length', String(value.length));
  }

  function sync(redraw = true) {
    const look = active();
    dialog.dataset.side = String(side);
    dialog.style.setProperty('--kit', look.kit);
    dialog.style.setProperty('--trim', look.trim);
    name.value = look.name;
    nameplate(look.name);
    for (const button of buttons('[data-field], [data-tab], [data-view], [data-side]')) {
      const d = button.dataset;
      const selected = d.field ? String(look[d.field as keyof Character]) === d.pick :
        d.tab ? d.tab === tab : d.view ? d.view === view : Number(d.side) === side;
      button.setAttribute('aria-pressed', String(selected));
    }
    for (const input of dialog.querySelectorAll<HTMLInputElement>('[data-color]')) {
      input.value = String(look[input.dataset.color as keyof Character]);
      const custom = !input.closest('.ce-colors')!.querySelector(`[data-pick="${input.value}"]`);
      input.parentElement!.style.setProperty('--custom', custom ? input.value : '');
      input.parentElement!.classList.toggle('is-set', custom);
    }
    for (const section of dialog.querySelectorAll<HTMLElement>('[data-section]')) section.hidden = section.dataset.section !== tab;
    find<HTMLButtonElement>('[data-action="undo"]').disabled = !undo.length;
    find<HTMLButtonElement>('[data-action="redo"]').disabled = !redo.length;
    if (tab === 'athlete') syncHeads();
    if (tab === 'locker') syncSlots();
    if (redraw) preview();
  }

  function change(data: Wardrobe, redraw = true) {
    undo.push({ data: draft, side });
    if (undo.length > 50) undo.shift();
    redo.length = 0;
    draft = data;
    sync(redraw);
  }

  function edit(patch: Partial<Character>, redraw = true) {
    change({ ...draft, roster: { ...draft.roster, [side]: { ...active(), ...patch } } }, redraw);
  }

  function history(from: Snapshot[], to: Snapshot[]) {
    const previous = from.pop();
    if (!previous) return;
    to.push({ data: draft, side: previous.side });
    draft = previous.data;
    side = previous.side;
    sync();
  }

  function slotAt(index: number, value: Character | null) {
    const slots = draft.slots.slice();
    slots[index] = value;
    change({ ...draft, slots }, false);
  }

  name.addEventListener('input', () => {
    nameplate(name.value.trim() || defaultCharacter(side).name);
  });
  name.addEventListener('change', () => {
    const value = name.value.trim() || defaultCharacter(side).name;
    if (value !== active().name) edit({ name: value }, false);
    name.value = value;
  });
  name.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.isComposing) name.blur();
  });

  // Preview native picker drags immediately. Commit a single undo step on change.
  for (const input of dialog.querySelectorAll<HTMLInputElement>('[data-color]')) {
    const field = input.dataset.color as keyof Character;
    input.addEventListener('input', () => preview({ ...active(), [field]: input.value }));
    input.addEventListener('change', () => edit({ [field]: input.value }));
  }

  dialog.addEventListener('click', event => {
    const button = (event.target as Element).closest('button');
    if (!button) return;
    const d = button.dataset;
    if (d.side) {
      side = Number(d.side) as PlayerId;
      sync();
    } else if (d.tab) {
      tab = d.tab;
      find('.ce-scroll').scrollTop = 0;
      sync(false);
    } else if (d.view) {
      view = d.view;
      sync();
    } else if (d.field) {
      if (button.getAttribute('aria-pressed') === 'true') return;
      const value = d.field === 'head' ? Number(d.pick) : d.pick;
      if (d.field === 'model') {
        const base = defaultCharacter(value === 'sol' ? 1 : 2);
        const current = active();
        const from = defaultCharacter(current.model === 'sol' ? 1 : 2);
        edit({ model: base.model, name: current.name === from.name ? base.name : current.name });
      } else {
        edit({ [d.field]: value });
      }
    } else if (d.slot) {
      const slot = draft.slots[Number(d.slot)];
      if (slot) edit(slot);
      else slotAt(Number(d.slot), active());
    } else if (d.remove) {
      slotAt(Number(d.remove), null);
    } else {
      switch (d.action) {
        case 'close': case 'cancel': dialog.close(); break;
        case 'undo': history(undo, redo); break;
        case 'redo': history(redo, undo); break;
        case 'reset': edit(defaultCharacter(side)); break;
        case 'random': edit(randomLook(active())); break;
        case 'save': {
          saved = draft;
          showRoster(saved.roster);
          const stored = saveWardrobe(saved, storage);
          dialog.close();
          notify(stored ? 'Characters saved' : 'Characters applied for this session only');
          break;
        }
      }
    }
  });

  dialog.addEventListener('close', () => {
    cancelAnimationFrame(pending);
    cancelAnimationFrame(animation);
    draft = saved;
  });
  document.querySelectorAll<HTMLButtonElement>('[data-edit-player]').forEach(button => {
    button.addEventListener('click', () => {
      draft = saved;
      side = Number(button.dataset.editPlayer) as PlayerId;
      tab = 'athlete';
      view = 'portrait';
      undo.length = redo.length = 0;
      sync();
      dialog.showModal();
      find('.ce-scroll').scrollTop = 0;
      find(`[data-side="${side}"]`).focus({ preventScroll: true });
    });
  });
  return dialog;
}
