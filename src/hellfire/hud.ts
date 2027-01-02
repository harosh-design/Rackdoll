import { athleteName } from '../render/beachArt';
import { FPS, MAX_TOUCHES, OPTIONS } from '../sim/constants';
import type { PlayerId } from '../sim/player';
import { POWER_LABELS } from '../sim/powerUps';
import { HORROR_HAZARD_LABELS } from '../render/horrorProps';
import { FURY, HEAT, SUPERS, type HellfireEvent } from './rules';
import type { Point } from './view/camera';
import type { HellfireWorld } from './world';

export interface HudContext {
  /** "You", "CPU · Club", "Player 2". */
  sideName(id: PlayerId): string;
  /** The key a person on this side holds to charge a flip. */
  chargeKey(id: PlayerId): string;
  project(x: number, y: number): Point;
  /** Where the readouts can start without covering the wall buttons, CSS px. */
  wallInset(): number;
}

type Tone = PlayerId | 0;
interface Call { text: string; note: string; tone: Tone; rank: number; seconds: number }

const REASONS = { floor: '', touches: 'Four touches', serveClock: 'Served too late', slab: 'Slab broken' } as Record<string, string>;
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();

const TEMPLATE = `
  ${([1, 2] as const).map(id => `
  <div class="hf-side hf-side-${id}" data-side="${id}">
    <p class="hf-who"><b></b><span data-name></span></p>
    <div class="hf-fury" role="meter" aria-label="Player ${id} fury" aria-valuemin="0" aria-valuemax="100"><i></i><em data-ready></em></div>
    <div class="hf-under"><span class="hf-pips" aria-hidden="true">${'<i></i>'.repeat(MAX_TOUCHES)}</span><span class="hf-status" data-status></span></div>
    <strong class="hf-score" data-score>0</strong>
  </div>`).join('')}
  <div class="hf-stake" data-level="0">
    <b data-value>1</b><span data-unit>point</span>
    <div class="hf-heat" aria-hidden="true">${HEAT.slice(1).map(stage => `<i title="${stage.name}"></i>`).join('')}</div>
    <p data-stage></p>
  </div>
  <p class="hf-serve" data-serve></p>
  <div class="hf-call" data-call hidden><b></b><span></span></div>
  <p class="hf-next" data-next></p>
  <div class="hf-high" data-high hidden><i></i><span></span></div>
`;

/** The match's readouts, over the picture. All text changes go through set() so an idle HUD costs nothing. */
export class HellfireHud {
  private readonly shown = new Map<string, string>();
  private call: (Call & { until: number }) | null = null;
  private readonly score: Record<PlayerId, number> = { 1: 0, 2: 0 };
  private readonly find = <T extends HTMLElement>(selector: string) => this.root.querySelector<T>(selector)!;
  private readonly sides: Record<PlayerId, HTMLElement>;

  constructor(private readonly root: HTMLElement, private readonly context: HudContext) {
    root.innerHTML = TEMPLATE;
    this.sides = { 1: this.find('.hf-side-1'), 2: this.find('.hf-side-2') };
  }

  private set(key: string, value: string, apply: (value: string) => void): void {
    if (this.shown.get(key) === value) return;
    this.shown.set(key, value);
    apply(value);
  }

  private text(key: string, element: HTMLElement, value: string): void {
    this.set(key, value, v => { element.textContent = v; });
  }

  startMatch(): void {
    this.call = null;
    this.find('[data-call]').hidden = true;
    this.score[1] = this.score[2] = 0;
    this.shown.clear();
  }

  /** Put a word across the court; a lesser one never interrupts a greater one. */
  private announce(text: string, note: string, tone: Tone, rank: number, seconds = 1.1): void {
    const now = performance.now() / 1000;
    if (this.call && this.call.until > now && this.call.rank > rank) return;
    this.call = { text, note, tone, rank, seconds, until: now + seconds };
    const element = this.find('[data-call]');
    element.querySelector('b')!.textContent = text;
    element.querySelector('span')!.textContent = note;
    element.dataset.tone = String(tone);
    element.dataset.rank = String(rank);
    element.style.setProperty('--hold', seconds + 's');
    // Re-entering the document restarts the animation.
    element.hidden = false;
    element.replaceWith(element);
    for (const animation of element.getAnimations({ subtree: true })) { animation.cancel(); animation.play(); }
  }

  handle(events: readonly HellfireEvent[], gw: HellfireWorld): void {
    for (const e of events) {
      switch (e.type) {
        case 'clash': this.announce('Clash', '', 0, 3, 1); break;
        case 'knockdown': this.announce('Floored', '', e.id === 1 ? 2 : 1, 2, 0.9); break;
        case 'heat':
          if (HEAT[e.level].value > 1) this.announce(HEAT[e.level].name, `This point is worth ${HEAT[e.level].value}`, 0, 3, 1.5);
          break;
        case 'super': this.announce(SUPERS[e.id].name, '', e.id, 5, 0.8); break;
        case 'block': this.announce('Blocked', e.torn ? 'It cost an arm' : '', e.id, 5, 1.3); break;
        case 'blast': {
          const { lastPointReason } = gw.game;
          const who = gw.singlePlayer ? (e.winner === 1 ? 'Your point' : 'CPU point') : `${athleteName(e.winner)} scores`;
          if (e.finale) this.announce('Finished', `${athleteName(e.winner)} wins`, e.winner, 9, 3.4);
          else this.announce(`+${e.value}`, [who, REASONS[lastPointReason ?? ''] ?? ''].filter(Boolean).join(' · '), e.winner, 8, 2);
          break;
        }
        case 'round': if (e.matchPoint) this.announce('Match point', athleteName(e.matchPoint), e.matchPoint, 4, 1.8); break;
      }
    }
  }

  update(gw: HellfireWorld): void {
    const { root } = this, now = performance.now() / 1000;
    this.set('inset', String(Math.round(this.context.wallInset())), v => { root.style.setProperty('--inset', v + 'px'); });
    for (const id of [1, 2] as const) this.updateSide(gw, id);

    const stake = this.find('.hf-stake'), stage = HEAT[gw.heatLevel];
    this.set('level', String(gw.heatLevel), v => { stake.dataset.level = v; root.dataset.level = v; });
    this.text('value', this.find('[data-value]'), String(stage.value));
    this.text('unit', this.find('[data-unit]'), stage.value === 1 ? 'point' : 'points');
    this.text('stage', this.find('[data-stage]'), gw.volleys > 0 ? `Rally ${gw.volleys}` : `First to ${OPTIONS.gameSet}`);
    const next = HEAT[gw.heatLevel + 1];
    const progress = gw.heatLevel + (next ? (gw.heat - stage.from) / (next.from - stage.from) : 0);
    this.set('heat', progress.toFixed(2), () => {
      stake.querySelectorAll<HTMLElement>('.hf-heat i').forEach((notch, i) => notch.style.setProperty('--on', String(Math.max(0, Math.min(1, progress - i)))));
    });

    const holder = gw.game.phase === 'play' ? gw.ball.ballOfPlayer : 0;
    const serve = this.find('[data-serve]');
    if (holder) {
      const seconds = gw.game.serveSecondsLeft;
      this.text('serve', serve, `${gw.isCpu(holder) || !gw.singlePlayer ? `${athleteName(holder)} serves` : 'Your serve'} · ${seconds}`);
      this.set('late', String(seconds <= 2), v => { serve.dataset.late = v; });
    }
    this.set('serving', String(holder !== 0), v => { serve.hidden = v !== 'true'; });

    const [trap] = gw.hazards ? gw.executerQueue.peek(1) : [];
    this.text('next', this.find('[data-next]'), trap ? `Next trap: ${sentence(HORROR_HAZARD_LABELS[trap.id])}` : '');

    // A ball above the picture is still worth knowing about.
    const ball = this.context.project(gw.ball.position.x * 30, gw.ball.position.y * 30), high = this.find('[data-high]');
    const above = ball.y < -8 && !gw.ballGone;
    this.set('above', String(above), v => { high.hidden = v !== 'true'; });
    if (above) {
      high.style.transform = `translateX(${Math.round(ball.x)}px)`;
      this.text('height', high.querySelector('span')!, `${Math.round((355 / 30) - gw.ball.position.y)} m`);
    }
    if (this.call && now > this.call.until) { this.call = null; this.find('[data-call]').hidden = true; }
  }

  private updateSide(gw: HellfireWorld, id: PlayerId): void {
    const side = this.sides[id], player = id === 1 ? gw.p1 : gw.p2, key = (name: string) => name + id;
    const score = gw.game.score[id], element = side.querySelector<HTMLElement>('[data-score]')!;
    if (score !== this.score[id]) {
      this.score[id] = score;
      element.animate([{ transform: 'scale(2.1)', filter: 'brightness(3)' }, { transform: 'scale(0.92)', offset: 0.45 }, { transform: 'scale(1)', filter: 'brightness(1)' }],
        { duration: 620, easing: 'cubic-bezier(.2,.8,.2,1)' });
    }
    this.text(key('score'), element, String(score));
    this.set(key('athlete'), athleteName(id), value => {
      side.querySelector('b')!.textContent = value;
      side.querySelector('.hf-fury')!.setAttribute('aria-label', value + ' fury');
    });
    this.text(key('name'), side.querySelector('[data-name]')!, this.context.sideName(id));
    const fury = Math.round(gw.fury[id]), full = fury >= FURY.full, meter = side.querySelector<HTMLElement>('.hf-fury')!;
    this.set(key('fury'), String(fury), v => { meter.style.setProperty('--fury', String(fury / FURY.full)); meter.setAttribute('aria-valuenow', v); });
    this.set(key('full'), String(full), v => { side.dataset.full = v; });
    const winding = gw.windingSuper(id);
    this.text(key('ready'), side.querySelector('[data-ready]')!, !full ? ''
      : gw.isCpu(id) ? `${SUPERS[id].name} ready`
        : winding === null ? `Hold ${this.context.chargeKey(id)} for ${SUPERS[id].name}` : winding < 1 ? 'Keep holding' : 'Release');
    const touches = Math.min(player.contact, MAX_TOUCHES);
    this.set(key('touches'), String(touches), () => {
      side.querySelectorAll<HTMLElement>('.hf-pips i').forEach((pip, i) => pip.classList.toggle('on', i < touches));
      side.dataset.last = String(touches >= MAX_TOUCHES);
    });
    this.text(key('status'), side.querySelector('[data-status]')!, this.statusOf(gw, id));
  }

  /** What else is going on with a side, most pressing first. */
  private statusOf(gw: HellfireWorld, id: PlayerId): string {
    const parts: string[] = [], player = id === 1 ? gw.p1 : gw.p2;
    const traps = gw.executers.filter(e => !e.dead && e.target.id === id);
    if (traps.length) parts.push(`${traps.length > 1 ? `${traps.length} traps` : sentence(HORROR_HAZARD_LABELS[traps[0].variant.id])} ${Math.max(...traps.map(e => e.secondsLeft))}s`);
    const power = gw.powerUps.active[id];
    if (power) parts.push(`${sentence(POWER_LABELS[power.kind])} ${Math.ceil(Math.max(0, power.expiresAt - gw.frame) / FPS)}s`);
    const cooldown = gw.swingCooldownFramesLeft(id);
    if (cooldown > 0) parts.push(`Flip ${Math.ceil(cooldown / FPS)}s`);
    if (player.injured) parts.push(`${player.detachedBodies.length} ${player.detachedBodies.length === 1 ? 'part' : 'parts'} lost`);
    return parts.slice(0, 3).join('  ·  ');
  }
}
