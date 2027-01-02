/**
 * The shader reads Player 1's hellfire from red, Player 2's ghostfire from green
 * and white-hot light from blue. The players shield the field behind them.
 */
export type Fuel = 'hell' | 'ghost' | 'light';

export const fuelOf = (id: 0 | 1 | 2): Fuel => (id === 1 ? 'hell' : id === 2 ? 'ghost' : 'light');
const CHANNELS: Record<Fuel, string> = { hell: '255,0,0', ghost: '0,255,0', light: '0,0,255' };
/** What the fuels look like when no shader is there to burn them. */
const EMBERS: Record<Fuel, string> = { hell: '255,112,28', ghost: '52,226,178', light: '255,226,188' };
let RGB = CHANNELS;
const blobs = new Map<Fuel, HTMLCanvasElement>();

/** Draw the fuels as shader channels, or as plain colours when the shader is missing. */
export function mixFuel(lit: boolean): void {
  const next = lit ? CHANNELS : EMBERS;
  if (next === RGB) return;
  RGB = next;
  blobs.clear();
}
const BLOB = 64;

function blobOf(fuel: Fuel): HTMLCanvasElement {
  let canvas = blobs.get(fuel);
  if (canvas) return canvas;
  canvas = document.createElement('canvas');
  canvas.width = canvas.height = BLOB;
  const ctx = canvas.getContext('2d')!;
  const glow = ctx.createRadialGradient(BLOB / 2, BLOB / 2, 0, BLOB / 2, BLOB / 2, BLOB / 2);
  for (const [stop, alpha] of [[0, 1], [0.25, 0.82], [0.5, 0.42], [0.75, 0.13], [1, 0]]) glow.addColorStop(stop, `rgba(${RGB[fuel]},${alpha})`);
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, BLOB, BLOB);
  blobs.set(fuel, canvas);
  return canvas;
}

/** Burn a soft spot into the field. */
export function burn(ctx: CanvasRenderingContext2D, fuel: Fuel, x: number, y: number, radius: number, heat: number): void {
  if (heat <= 0.004 || radius <= 0) return;
  ctx.globalAlpha = Math.min(1, heat);
  ctx.drawImage(blobOf(fuel), x - radius, y - radius, radius * 2, radius * 2);
  ctx.globalAlpha = 1;
}

export const ink = (fuel: Fuel, heat: number): string => `rgba(${RGB[fuel]},${Math.max(0, Math.min(1, heat))})`;
