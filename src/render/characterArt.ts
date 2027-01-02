import { defaultCharacter, models, type Character } from '../characters';

type Model = Character['model'];
export type Artwork = HTMLImageElement | HTMLCanvasElement;
export type View = 'portrait' | 'atlas';
const originals = new Map<string, HTMLImageElement>();
let loading: Promise<void> | undefined;

export function loadBeachArt(): Promise<void> {
  const files = [...models, ...models.map(name => name + '-lobby'), 'heads'];
  loading ??= Promise.all(files.map(async file => {
    const image = new Image();
    image.src = import.meta.env.BASE_URL + 'art/beach/' + file + '.webp';
    try {
      await image.decode();
      originals.set(file, image);
    } catch {
      console.warn('Could not load player art: ' + file);
    }
  })).then(() => {});
  return loading;
}

export function original(model: Model, view: View): HTMLImageElement | undefined {
  return originals.get(view === 'portrait' ? model + '-lobby' : model);
}

export const hasExtraHeads = () => originals.has('heads');

// Coordinates in the original 512 × 900 posters and 1280 × 640 joint sheets.
// Fabric, hair and skin have distinct shading ramps. Keep the volleyball,
// white seams, lenses and other details out of the color channels.
const enum Material { Fixed = 1, Hair, Band, Suit, Cuff }
type Brush = (material: Material, path: string) => void;

function bodyMasks(sol: boolean, poster: boolean, fill: Brush) {
  if (!poster) {
    fill(Material.Cuff, 'M241 430H320V530H241Z');
    fill(Material.Suit, sol
      ? 'M640 86Q795 163 960 86V310H640Z'
      : 'M640 100Q800 135 960 100V300H640Z');
    if (sol) fill(Material.Suit, 'M451 25L437 96Q438 139 482 133Q527 131 524 97L509 25L519 31L537 93Q580 159 540 192Q482 169 418 192Q390 152 427 90L445 31Z');
  } else if (sol) {
    fill(Material.Fixed, 'M34 571Q47 512 108 512Q164 509 182 563L153 612L137 627L109 663Q51 688 34 611Z');
    fill(Material.Suit, 'M190 324L182 397Q183 442 248 435Q310 433 308 386L282 302L297 305L334 371Q383 422 355 507Q262 476 177 519Q119 467 172 383L181 333Z');
    fill(Material.Suit, 'M134 631L146 610Q231 714 319 673L365 656L369 675Q326 703 250 776L229 779Q177 667 134 631Z');
    fill(Material.Cuff, 'M16 672Q56 645 76 670L81 707Q51 685 29 719Z M372 626L391 599Q417 605 428 631L401 662Q398 641 372 626Z');
  } else {
    fill(Material.Suit, 'M127 644Q295 701 376 664L397 694Q329 718 283 773L249 776Q180 687 121 691Z');
    fill(Material.Cuff, 'M1 707Q35 691 63 705L66 749Q32 738 0 755Z M389 619Q405 568 442 586L474 616Q440 598 420 657Z');
  }
}

interface Head {
  hair: string;
  band: string;
  cheek: [x: number, y: number, radius: number];
}

// Masks follow the hairline, with a second pass for loose strands at the band.
function stockHead(sol: boolean, poster: boolean): Head {
  if (sol) return poster ? {
    hair: 'M0 0H390V244L304 265L316 208L297 149L241 170L226 210L219 200Q189 177 185 206Q186 229 211 231L205 261L190 321Q169 342 140 346Q96 346 81 408H0Z',
    band: 'M161 213Q181 126 261 117Q344 108 351 182L328 201L301 150L232 168Z M183 122L208 96L232 114L191 139Z',
    cheek: [252, 211, 13],
  } : {
    hair: 'M0 0H310V219L213 226L222 178L207 131L165 146L149 179Q117 143 122 184L145 205L139 286H0Z',
    band: 'M100 178Q126 94 197 99Q255 99 255 155L228 167L212 132L153 149Z M119 99L152 83L170 101L128 116Z',
    cheek: [177, 175, 10],
  };
  return poster ? {
    hair: 'M0 0H400V213L298 201L284 179Q311 128 274 132L258 154L248 132L145 134Z',
    band: 'M146 141L159 83L195 77L283 94L315 128L307 160L250 121L194 111Z',
    cheek: [225, 160, 12],
  } : {
    hair: 'M0 0H300V229L221 217L213 178Q242 122 207 133L193 163L181 132L88 147Z',
    band: 'M78 151L104 92L136 86L209 105L241 138L239 163L192 127L148 114Z',
    cheek: [160, 166, 9],
  };
}

const extraHeads: Head[] = [
  {
    hair: 'M0 0H620V532L513 532L554 412L541 317L507 235L453 221L381 285L337 345L326 380Q257 295 255 383Q260 420 288 430L270 514L0 550Z',
    band: 'M219 428Q235 208 437 182Q515 177 550 270L458 222Q309 262 219 428Z',
    cheek: [412, 362, 30],
  }, {
    hair: 'M650 0H1254V540H1060L1065 505L1096 414L1078 312L1054 239L966 240L913 299L883 370L852 338Q793 301 798 367Q803 412 851 430L864 506L808 549H650Z',
    band: 'M774 398Q794 234 964 201Q1046 188 1072 260L1015 233L910 275Z',
    cheek: [960, 362, 29],
  }, {
    hair: 'M90 655H575V1077L493 1043L481 984Q518 894 462 899L402 882L280 828L145 881Z',
    band: 'M135 929L145 821Q237 751 363 788Q527 830 536 961L508 957Q440 846 282 842Q164 858 135 929Z',
    cheek: [306, 942, 30],
  }, {
    hair: 'M680 606H1254V1080L1108 1080L1081 1004Q1145 892 1076 893L1023 931L955 846L855 823L752 892Z',
    band: 'M751 903Q764 745 928 775Q1147 817 1152 979L1119 946Q1034 826 865 830Q784 840 751 903Z',
    cheek: [911, 939, 30],
  },
];

export const emblems = {
  None: 'M2 12H22',
  Streaks: 'M1 10L23 3L22 9L2 15Z M4 17L21 12L19 17L6 21Z',
  Bolt: 'M13 1L3 14H11L8 24L22 8H14L18 1Z',
  Star: 'M12 0L15 8L24 9L17 15L19 24L12 19L5 24L7 15L0 9L9 8Z',
  Bat: 'M0 4Q6 4 10 10L11 6L12 9L14 6L15 10Q19 4 24 4L22 13Q18 11 18 17Q14 15 12 21Q10 15 6 17Q6 11 2 13Z',
  Sun: 'M12 0L14 6L20 3L18 9L24 12L18 14L21 21L14 18L12 24L10 18L3 21L6 14L0 12L6 9L4 3L10 6Z M16 12A4 4 0 1 0 8 12A4 4 0 1 0 16 12Z',
};

function decal(ctx: CanvasRenderingContext2D, shape: keyof typeof emblems, color: string,
  x: number, y: number, radius: number, angle: number) {
  if (shape === 'None') return;
  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(radius / 12, radius / 12);
  ctx.translate(-12, -12);
  ctx.fillStyle = color;
  ctx.globalAlpha = 0.84;
  ctx.fill(new Path2D(emblems[shape]), 'evenodd');
  ctx.restore();
}

function drawHead(ctx: CanvasRenderingContext2D, mask: CanvasRenderingContext2D, fill: Brush,
  look: Character, poster: boolean) {
  const sol = look.model === 'sol';
  const extra = originals.get('heads');
  let head = stockHead(sol, poster);
  ctx.save();
  mask.save();
  if (look.head && extra) {
    // Replace just the head. Leave the neck and shoulders in the torso layer.
    if (poster) {
      ctx.fillStyle = 'black';
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fill(new Path2D(sol
        ? 'M0 0H512V284L271 290L268 248L211 246L191 321Q169 342 140 346Q96 346 81 408H0Z'
        : 'M0 0H512V240L302 222L294 184L213 206L200 251H0Z'));
      ctx.globalCompositeOperation = 'source-over';
    } else {
      ctx.clearRect(0, 0, 320, 320);
    }
    const second = look.head === 2;
    const scale = sol ? (poster ? 0.43 : 0.34) : (poster ? 0.44 : 0.36);
    const x = (sol ? (poster ? 70 : 31) : (poster ? 73 : 42)) - (second ? sol ? 535 : 610 : 0) * scale;
    const y = sol ? (poster ? 54 : 48) : (poster ? -265 : -183);
    const left = second ? 627 : 0, top = sol ? 0 : 606;
    ctx.setTransform(scale, 0, 0, scale, x, y);
    mask.setTransform(scale, 0, 0, scale, x, y);
    if (poster) {
      // Feather the new neck into the existing portrait below the jaw.
      const layer = surface(627, 605);
      layer.drawImage(extra, left, top, 627, 605, 0, 0, 627, 605);
      layer.translate(sol ? (second ? 300 : 360) : (second ? 364 : 380), sol ? 564 : 575);
      layer.scale(1.6, 1);
      const fade = layer.createRadialGradient(0, 0, 28, 0, 0, 79);
      fade.addColorStop(0, 'black');
      fade.addColorStop(1, 'transparent');
      layer.globalCompositeOperation = 'destination-out';
      layer.fillStyle = fade;
      layer.fillRect(-80, -80, 160, 160);
      ctx.drawImage(layer.canvas, left, top);
    } else {
      ctx.drawImage(extra, left, top, 627, 605, left, top, 627, 605);
    }
    head = extraHeads[(sol ? 0 : 2) + look.head - 1];
  }
  fill(Material.Hair, head.hair);
  fill(Material.Band, head.band);
  if (!sol && !look.head) {
    fill(Material.Fixed, poster
      ? 'M146 143Q209 91 279 133L258 139Q249 130 229 133Q219 155 195 159L174 151L151 177Z'
      : 'M84 152Q148 102 214 136L193 139L165 134Q157 154 126 163L111 155L90 179Z');
  }
  mask.restore();
  const transform = ctx.getTransform();
  ctx.restore();
  return () => {
    ctx.save();
    ctx.setTransform(transform);
    decal(ctx, look.paint, look.paintColor, ...head.cheek, sol ? 0.22 : -0.22);
    ctx.restore();
  };
}

function rgb(hex: string): number[] {
  return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
}

/** Move the midtone of a material while retaining its shadows and highlights. */
function ramp(hex: string, mid: number) {
  const values = new Uint8ClampedArray(256 * 3);
  rgb(hex).forEach((value, channel) => {
    for (let i = 0; i < 256; i++) {
      values[3 * i + channel] = i < mid ? value * i / mid
        : value + (255 - value) * Math.pow((i - mid) / (255 - mid), 1.65);
    }
  });
  return values;
}

function fabricPrint(pattern: Character['pattern'], scale: number) {
  const side = Math.round(30 * scale);
  const ctx = surface(side, side);
  ctx.fillStyle = '#fff';
  if (pattern === 'Checkers') {
    ctx.fillRect(0, 0, side / 2, side / 2);
    ctx.fillRect(side / 2, side / 2, side / 2, side / 2);
  } else if (pattern === 'Stars') {
    ctx.translate(side * 0.21, side * 0.21);
    ctx.scale(side / 42, side / 42);
    ctx.fill(new Path2D(emblems.Star));
  } else if (pattern === 'Stripes') {
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = side / 4;
    for (let i = 0; i <= 2; i++) {
      ctx.beginPath(); ctx.moveTo(-side, side * (i + 1)); ctx.lineTo(2 * side, side * (i - 2)); ctx.stroke();
    }
  }
  return { side, pixels: ctx.getImageData(0, 0, side, side).data };
}

function shade(ctx: CanvasRenderingContext2D, mask: CanvasRenderingContext2D, look: Character, poster: boolean) {
  const sol = look.model === 'sol', base = defaultCharacter(sol ? 1 : 2);
  const { width, height } = ctx.canvas;
  const image = ctx.getImageData(0, 0, width, height), pixels = image.data;
  const zones = mask.getImageData(0, 0, width, height).data;
  const hair = ramp(look.hair, look.head ? 61 : sol ? 70 : 142);
  const gear = ramp(look.headwear, sol ? 161 : 164);
  const cloth = ramp(look.kit, sol ? 154 : 161);
  const trim = ramp(look.trim, 193);
  const cuffs = ramp(look.wrists, sol ? 141 : 155);
  const print = look.pattern !== 'Solid' ? fabricPrint(look.pattern, poster ? 1 : 0.8) : null;
  const reference = rgb(base.skin);
  const skin = rgb(look.skin).map((tone, i) => {
    const curve = new Uint8ClampedArray(256);
    for (let n = 0; n < 256; n++) {
      const pivot = reference[i];
      curve[n] = n <= pivot ? n * tone / pivot :
        tone + (255 - tone) * Math.pow((n - pivot) / (255 - pivot), tone < pivot ? 1.35 : 1);
    }
    return curve;
  });
  for (let i = 0; i < pixels.length; i += 4) {
    if (!pixels[i + 3]) continue;
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    let material = Math.round(zones[i] / 40);
    if (material === Material.Fixed) continue;
    const fabric = sol
      ? (g < r * 0.52 && b > g * 0.61) || (r > g + 46 && b > g * 0.81)
      : g > r * 1.18 && b > r * 1.18;
    const light = (r + 2 * g + b) >> 2;
    let palette: Uint8ClampedArray;
    let shade = sol ? Math.round((r * 0.86) + (g * 0.14)) : g;
    let ink = 0;
    if (material === Material.Band && !fabric) {
      // Preserve wisps crossing the headband and the underside of the visor.
      if (sol && r > 165 && g > r * 0.56 && b < g * 0.45) continue;
      material = Material.Hair;
    }
    if (material === Material.Hair) {
      if (look.hair === base.hair && !look.head) continue;
      palette = hair;
      shade = light;
    } else if (material === Material.Band) {
      if (look.headwear === base.headwear) continue;
      palette = gear;
    } else if (material === Material.Cuff && fabric) {
      if (look.wrists === base.wrists) continue;
      palette = cuffs;
    } else if (material === Material.Suit && r > 110 && g > r * 0.54 && b < g * 0.49) {
      if (look.trim === base.trim) continue;
      palette = trim;
      shade = (r + g) >> 1;
    } else if (material === Material.Suit && fabric) {
      if (look.kit === base.kit && !print) continue;
      palette = cloth;
      if (print) {
        const x = (i / 4) % width, y = Math.floor(i / 4 / width);
        ink = print.pixels[4 * ((y % print.side) * print.side + (x % print.side)) + 3] / 310;
      }
    } else {
      if (look.skin === base.skin) continue;
      const weight = Math.max(0, Math.min(1, (r - b) / 36, (r - g) / 25));
      pixels[i] += weight * (skin[0][r] - r);
      pixels[i + 1] += weight * (skin[1][g] - g);
      pixels[i + 2] += weight * (skin[2][b] - b);
      continue;
    }
    for (let c = 0; c < 3; c++) {
      const v = palette[shade * 3 + c];
      pixels[i + c] = v + ink * (trim[shade * 3 + c] - v);
    }
  }
  ctx.putImageData(image, 0, 0);
}

function surface(width: number, height: number) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas.getContext('2d', { willReadFrequently: true })!;
}

/** Bake a reusable texture on edit. No pixel work takes place in the match loop. */
export function dress(look: Character, view: View | 'face'): Artwork | undefined {
  const image = original(look.model, view === 'face' ? 'atlas' : view);
  if (!image) return;
  const sol = look.model === 'sol', poster = view === 'portrait';
  const base = defaultCharacter(sol ? 1 : 2);
  if ((Object.keys(base) as (keyof Character)[]).every(k => k === 'name' || base[k] === look[k])) return image;
  const ctx = view === 'face' ? surface(320, 320) : surface(image.naturalWidth, image.naturalHeight);
  const mask = surface(ctx.canvas.width, ctx.canvas.height);
  const fill: Brush = (material, path) => {
    mask.fillStyle = 'rgb(' + material * 40 + ' 0 0)';
    mask.fill(new Path2D(path));
  };
  ctx.drawImage(image, 0, 0);
  if (view !== 'face') bodyMasks(sol, poster, fill);
  const paintFace = drawHead(ctx, mask, fill, look, poster);
  shade(ctx, mask, look, poster);
  paintFace();
  if (view === 'face') return ctx.canvas;
  if (poster) {
    if (sol) decal(ctx, look.tattoo, '#241727', 375, 352, 32, -0.5);
    else decal(ctx, look.tattoo, '#241727', 412, 344, 38, -0.24);
    if (sol) decal(ctx, look.tattoo, '#241727', 119, 402, 30, 0.52);
    else decal(ctx, look.tattoo, '#241727', 99, 341, 38, 0.28);
  } else {
    decal(ctx, look.tattoo, '#241727', 1041, 153, sol ? 31 : 39, -Math.PI / 2);
  }
  return ctx.canvas;
}
