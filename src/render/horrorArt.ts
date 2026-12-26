import { outlinePath } from './dollArt';
import { HorrorBackground } from './horrorBackground';
import { loadHorrorProps } from './horrorProps';
import type { WeatherEffects } from './weather';

let tombHand: HTMLImageElement | undefined;
let background: HorrorBackground | undefined;
let loading: Promise<void> | undefined;

function loadImage(file: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not load horror art: ' + file));
    image.src = import.meta.env.BASE_URL + 'art/horror/' + file;
  });
}

/** Load court scenery and props once for both editions. */
export function loadHorrorArt(): Promise<void> {
  loading ??= Promise.allSettled([
    loadImage('background-moonlit.webp').then(plate => { background = new HorrorBackground(plate); }),
    loadImage('props/tomb-hand.webp').then(image => { tombHand = image; }),
    loadHorrorProps(),
  ]).then(results => {
    for (const result of results) if (result.status === 'rejected') console.warn(result.reason);
  });
  return loading;
}

export function drawHorrorBackground(ctx: CanvasRenderingContext2D, width: number, height: number, floorY: number, seconds: number,
  weather?: WeatherEffects, weatherSeconds = seconds, reducedMotion = false): void {
  if (background) background.draw(ctx, width, height, floorY, seconds, weather, weatherSeconds, reducedMotion);
  else {
    ctx.fillStyle = '#4c66a2'; ctx.fillRect(0, 0, width, floorY);
    ctx.fillStyle = '#75567b'; ctx.fillRect(0, floorY, width, height - floorY);
    weather?.drawSky(ctx, width, height, floorY, weatherSeconds, reducedMotion);
  }
}

/** The hand at the edge of a broken Tomb slab is a scenery prop. */
export function drawSkeletonPart(ctx: CanvasRenderingContext2D, name: 'FingerRight' | 'HandRight'): void {
  if (!tombHand) {
    const path = outlinePath(name);
    ctx.fillStyle = '#ecdbac';
    ctx.fill(path); ctx.strokeStyle = '#111019'; ctx.lineWidth = 1.4; ctx.stroke(path);
    return;
  }
  // Preserve the wrist and palm registration on the two-cell prop sheet.
  if (name === 'FingerRight') {
    ctx.drawImage(tombHand, 0, 0, 256, 256, -6.448823529411765, -8.593823529411763, 17.31764705882353, 17.31764705882353);
  } else {
    ctx.drawImage(tombHand, 256, 0, 256, 256, -13.792647058823531, -14.482647058823533, 30.15529411764706, 30.15529411764706);
  }
}
