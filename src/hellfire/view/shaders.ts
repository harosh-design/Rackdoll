/**
 * GLSL for the Hellfire picture. Two texture conventions meet here: uploaded
 * canvases have their first row at the top (sampled with `uv`), and rendered
 * targets have it at the bottom (sampled with `st`). `uv` runs down the
 * screen, like the world's y.
 */
export const VERTEX = `#version 300 es
in vec2 a;
out vec2 uv;
out vec2 st;
void main() {
  st = a * 0.5 + 0.5;
  uv = vec2(st.x, 1.0 - st.y);
  gl_Position = vec4(a, 0.0, 1.0);
}`;

const HEAD = `#version 300 es
precision highp float;
in vec2 uv;
in vec2 st;
out vec4 o;
uniform sampler2D uNoise;
uniform float uTime;
vec4 noise(vec2 p) {
  // Value noise off a small tiling texture, smoothed across each texel.
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return texture(uNoise, (i + f + 0.5) / 256.0);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * noise(p).x; p = p * 2.03 + 17.3; a *= 0.5; }
  return v;
}
vec2 turn(vec2 p, float r) { float c = cos(r), s = sin(r); return vec2(c * p.x - s * p.y, s * p.x + c * p.y); }
vec3 fire(float v) {
  vec3 c = vec3(0.35, 0.02, 0.03) * smoothstep(0.06, 0.16, v);
  c = mix(c, vec3(1.0, 0.16, 0.02), smoothstep(0.2, 0.4, v));
  c = mix(c, vec3(1.0, 0.5, 0.06), smoothstep(0.4, 0.62, v));
  return mix(c, vec3(1.0, 0.9, 0.55), smoothstep(0.62, 0.9, v));
}
`;

/** The arena's great light, and everything beyond it. Rendered at reduced size. */
export const SKY = `${HEAD}
uniform vec4 uCam;    // far camera: centre, view size, world px
uniform vec3 uDisc;   // centre, radius
uniform int uStyle;
uniform float uHeat;
uniform float uFlash;
uniform float uPulse;
uniform vec3 uTop;
uniform vec3 uLow;
uniform vec3 uCold;
uniform vec3 uHot;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

vec3 moon(vec2 p, float d, vec3 tint) {
  p = turn(p, 0.62);
  float seas = fbm(p * 2.6 + 5.0);
  float craters = 0.0;
  for (int i = 0; i < 3; i++) {
    float s = 2.1 + float(i) * 2.3;
    vec2 c = p * s + float(i) * 9.1, cell = floor(c);
    vec2 at = fract(c) - 0.5 - (vec2(hash(cell), hash(cell + 3.1)) - 0.5) * 0.5;
    float r = 0.16 + 0.2 * hash(cell + 7.7), e = length(at);
    craters += (smoothstep(r, r * 0.72, e) * -0.1 + smoothstep(r * 0.3, 0.0, abs(e - r)) * 0.15 * step(0.0, dot(at, vec2(-0.6, -0.8)))) * step(0.5, hash(cell + 1.3));
  }
  float shade = 0.38 - 0.09 * smoothstep(0.35, 0.7, seas) + craters * 0.1;
  float limb = pow(max(0.0, 1.0 - d * d), 0.28);
  return tint * shade * mix(0.5, 1.12, limb);
}

vec3 furnace(vec2 p, float d) {
  float flame = fbm(vec2(p.x * 3.4 + fbm(p * 3.0 + uTime * 0.3) * 1.6, p.y * 2.3 + uTime * 0.5));
  float body = smoothstep(1.2, -0.5, -p.y * 0.8 + (flame - 0.5) * 1.6) * 0.7 + flame * 0.62;
  vec3 c = fire(body * (0.4 + 0.2 * uHeat)) * (0.3 + 0.2 * uHeat);
  float bars = smoothstep(0.03, 0.055, abs(fract(p.x * 3.5 + 0.5) - 0.5) / 3.5);
  bars *= smoothstep(0.022, 0.04, abs(abs(p.y) - 0.36));
  c *= mix(0.045, 1.0, bars);
  float a = atan(p.y, p.x);
  float rivet = smoothstep(0.045, 0.03, length(vec2((fract(a * 16.0 / 6.2832) - 0.5) * 6.2832 / 16.0 * 0.925, d - 0.925)));
  vec3 iron = vec3(0.075, 0.05, 0.06) + rivet * vec3(0.2, 0.09, 0.05) + smoothstep(0.02, 0.0, abs(d - 0.862)) * vec3(0.4, 0.13, 0.04);
  return mix(c, iron, smoothstep(0.855, 0.865, d));
}

vec3 rose(vec2 p, float d) {
  float a = atan(p.y, p.x), n = 12.0;
  float ring = d < 0.3 ? 0.0 : d < 0.62 ? 1.0 : 2.0;
  float k = ring == 0.0 ? 6.0 : ring == 1.0 ? n : n * 2.0;
  float cell = floor(a / 6.2832 * k + 0.5 + ring * 0.5), local = abs(fract(a / 6.2832 * k + 0.5 + ring * 0.5) - 0.5);
  float petal = ring == 0.0 ? smoothstep(0.27, 0.25, d + local * 0.1)
    : ring == 1.0 ? smoothstep(0.0, 0.02, 0.135 - length(vec2(local * 6.2832 / k * d, (d - 0.46) * 0.95)))
    : smoothstep(0.0, 0.02, 0.105 - length(vec2(local * 6.2832 / k * d * 1.3, (d - 0.785) * 0.72)));
  // Lead between the panes.
  petal *= smoothstep(0.004, 0.02, (0.5 - local) * 6.2832 / k * d);
  float h = hash(vec2(mod(cell, k), ring));
  vec3 glass = h < 0.34 ? vec3(0.95, 0.12, 0.16) : h < 0.6 ? vec3(0.42, 0.13, 0.85) : h < 0.82 ? vec3(1.0, 0.55, 0.12) : vec3(0.1, 0.72, 0.62);
  glass = mix(glass, vec3(0.5, 0.26, 0.62), 0.62);
  glass = mix(glass, vec3(1.0, 0.18, 0.06), uHeat * 0.55);
  float grain = 0.85 + 0.2 * noise(p * 26.0).x;
  vec3 stone = vec3(0.045, 0.03, 0.055) * (0.6 + noise(p * 40.0).x);
  return mix(stone, glass * grain * (0.26 + 0.2 * uHeat) * (0.8 + 0.3 * noise(p * 5.0 + ring).y), petal);
}

void main() {
  vec2 w = uCam.xy + (uv - 0.5) * uCam.zw;
  vec2 p = (w - uDisc.xy) / uDisc.z;
  float d = length(p);
  float height = clamp((w.y + 330.0) / 690.0, 0.0, 1.0);
  vec3 light = mix(uCold, uHot, uHeat);
  vec3 c = mix(uTop, uLow, pow(height, 1.5));
  c = mix(c, c * vec3(1.55, 0.62, 0.6) + vec3(0.05, 0.0, 0.0), uHeat * 0.75);
  float drift = uTime * 0.014;

  if (uStyle == 0) {
    vec2 g = w / 7.0; vec2 cell = floor(g);
    float star = step(0.994, hash(cell)) * smoothstep(0.32, 0.0, length(fract(g) - 0.5));
    c += star * (0.55 + 0.3 * sin(uTime + hash(cell + 2.0) * 40.0)) * (1.0 - height) * vec3(0.8, 0.85, 1.0);
  } else if (uStyle == 2) {
    // Canvas stripes of the big top, gathered above the ring.
    vec2 top = w - vec2(uDisc.x, -760.0);
    float ang = atan(top.x, top.y);
    float stripe = smoothstep(-0.12, 0.12, sin(ang * 34.0 + 0.02 * sin(w.y * 0.03 + uTime)));
    vec3 cloth = mix(vec3(0.2, 0.05, 0.08), vec3(0.25, 0.11, 0.1), stripe) * (0.32 + 0.4 * noise(w * vec2(0.09, 0.012)).x);
    c = mix(cloth * (1.0 - height * 0.72), c, 0.3);
  } else {
    // Coursed stone.
    vec2 b = w / vec2(58.0, 27.0); b.x += step(1.0, mod(b.y, 2.0)) * 0.5;
    vec2 f = abs(fract(b) - 0.5);
    float seam = smoothstep(0.5, 0.455, f.x) * smoothstep(0.5, 0.42, f.y);
    c *= (0.72 + 0.16 * hash(floor(b)) * seam + 0.1 * noise(w * 0.12).x) * mix(0.8, 1.0, seam);
  }

  // The light spills over cloud, haze and stone.
  float spill = 1.0 / (1.0 + d * d * 1.6);
  if (uStyle != 3) {
    float cloud = fbm(vec2(w.x * 0.0052 + drift, w.y * 0.0105) + fbm(w * 0.006 - drift) * 1.3);
    float body = smoothstep(0.42, 0.78, cloud);
    c = mix(c, mix(c * 0.75, light * 0.3, spill), body * (uStyle == 0 ? 0.55 : 0.3));
  }
  c += light * (0.16 * exp(-max(0.0, d - 1.0) * 2.0) + 0.08 * exp(-max(0.0, d - 1.0) * 0.8)) * (0.75 + 0.5 * uHeat + 0.5 * uPulse);
  // Sampling around a circle keeps the rays seamless.
  vec2 dir = p / max(d, 0.001);
  float ray = noise(dir * 4.6 + uTime * 0.04).x * noise(dir * 11.0 - uTime * 0.06 + 40.0).x;
  c += light * pow(ray, 1.5) * 0.1 * exp(-max(0.0, d - 0.9) * 0.9) * step(0.9, d);

  float inside = smoothstep(1.0, 0.988, d);
  if (uStyle == 0) {
    vec3 m = moon(p, d, mix(vec3(1.12, 1.02, 0.94), vec3(1.5, 0.34, 0.16), uHeat)) * (1.0 + 0.35 * uPulse);
    float veil = smoothstep(0.52, 0.8, fbm(vec2(w.x * 0.0062 + drift * 1.4, w.y * 0.013) + 8.0));
    c = mix(c, mix(m, light * 0.2, veil * 0.4), inside);
  } else if (uStyle == 1) {
    c = mix(c, furnace(p, d), inside);
  } else if (uStyle == 2) {
    // A burning hoop: flames lick outward from the rim.
    float lick = noise(dir * (6.0 + d * 3.0) + vec2(0.0, uTime * 1.0)).x * 0.6 + noise(dir * (15.0 + d * 6.0) + vec2(9.0, uTime * 1.9)).x * 0.4;
    float band = d - 0.95;
    float hoop = band > 0.0 ? 1.0 - band / (0.07 + 0.11 * lick + 0.06 * uHeat) : 1.0 + band / 0.045;
    c = mix(c, c * 0.35, inside * 0.7);
    c += fire(clamp(hoop, 0.0, 1.0) * (0.34 + 0.16 * uHeat + 0.4 * lick)) * (0.36 + 0.3 * uHeat);
    for (int i = 0; i < 2; i++) {
      // Two spotlights cross the haze, slowly.
      float s = float(i) * 3.0 - 1.5;
      vec2 from = vec2(uDisc.x + s * 330.0, -470.0), dir = normalize(vec2(-s * 0.35 + 0.42 * sin(uTime * (0.12 + 0.03 * float(i)) + s * 2.0), 1.0));
      vec2 r = w - from; float along = dot(r, dir), off = abs(r.x * dir.y - r.y * dir.x);
      float beam = smoothstep(1.0, 0.1, off / (10.0 + along * 0.15)) * exp(-along * 0.0024) * step(0.0, along);
      c += beam * mix(vec3(0.95, 0.72, 0.4), vec3(1.0, 0.25, 0.12), uHeat) * 0.1;
    }
  } else {
    c = mix(c, rose(p, d), inside);
    // Coloured shafts fall from the window.
    vec2 r = w - uDisc.xy; float x = (r.x - r.y * 0.28) / uDisc.z;
    float shaft = smoothstep(1.1, 0.2, abs(x)) * smoothstep(0.0, 260.0, r.y) * noise(vec2(x * 9.0, 2.0)).x;
    c += mix(vec3(0.5, 0.2, 0.75), vec3(1.0, 0.25, 0.1), uHeat) * shaft * 0.14;
  }
  c += uFlash * vec3(0.62, 0.66, 0.95) * (0.35 + 0.65 * fbm(w * 0.008));
  o = vec4(max(c, 0.0), 1.0);
}`;

/** Lights the drawn layers, hangs fog between them and turns the heat field into flames. */
export const SCENE = `${HEAD}
uniform sampler2D uSky;
uniform sampler2D uBack;
uniform sampler2D uFront;
uniform sampler2D uField;
uniform vec4 uCam;
uniform vec4 uBackCam;
uniform vec4 uFarCam;
uniform vec3 uDisc;
uniform vec3 uAmbient;
uniform vec3 uKey;
uniform vec3 uFog;
uniform float uHeat;
uniform float uFloor;
uniform vec4 uLight[8];      // x, y, reach, strength
uniform vec3 uLightColor[8];

vec2 toUv(vec2 w) { return (w - uCam.xy) / uCam.zw + 0.5; }
float alphaAt(sampler2D s, vec2 p) { return texture(s, p).a; }

/** Comic flames: the field is cut into flat, crisp-edged bands of colour. */
vec4 flames(float v, vec3 deep, vec3 body, vec3 bright, vec3 core) {
  float s = 0.025;
  vec3 c = deep;
  c = mix(c, body, smoothstep(0.24 - s, 0.24 + s, v));
  c = mix(c, bright, smoothstep(0.46 - s, 0.46 + s, v));
  c = mix(c, core, smoothstep(0.86 - s, 0.86 + s, v));
  return vec4(c, smoothstep(0.1 - s, 0.1 + s, v));
}

vec3 heatOver(vec3 c, vec2 at, vec2 w, float gain) {
  vec2 warp = (noise(w * vec2(0.034, 0.024) + vec2(0.0, uTime * 3.1)).xy - 0.5) * 15.0
            + (noise(w * vec2(0.085, 0.06) + vec2(7.0, uTime * 6.3)).xy - 0.5) * 8.0;
  vec3 raw = texture(uField, at).rgb;
  vec3 v = texture(uField, at + warp / uCam.zw).rgb;
  // Rising noise eats holes in anything big, so an explosion has flames in it and not just an outline.
  float lick = noise(w * vec2(0.05, 0.032) + vec2(3.0, uTime * 2.7)).z * 0.6 + noise(w * vec2(0.12, 0.085) + vec2(0.0, uTime * 5.1)).w * 0.4;
  // Where the field was cut out for a doll or the ball, nothing may lick over it.
  v = mix(raw, v, smoothstep(0.0, 0.2, raw));
  v.rg *= gain * mix(vec2(0.62 + 0.72 * lick), vec2(0.1 + 1.2 * lick), smoothstep(0.35, 0.95, v.rg));
  float white = v.b * (0.4 + 1.0 * lick);
  vec4 hell = flames(v.r, vec3(0.5, 0.02, 0.05), vec3(1.0, 0.2, 0.03), vec3(1.0, 0.55, 0.08), vec3(1.0, 0.94, 0.7));
  vec4 ghost = flames(v.g, vec3(0.01, 0.17, 0.27), vec3(0.03, 0.62, 0.55), vec3(0.2, 0.95, 0.66), vec3(0.78, 1.0, 0.9));
  c = mix(c, hell.rgb * (0.82 + 0.7 * min(v.r, 1.2)), hell.a * 0.92);
  c = mix(c, ghost.rgb * (0.82 + 0.7 * min(v.g, 1.2)), ghost.a * 0.92);
  return c + vec3(1.0, 0.95, 0.88) * white * white * 1.7 * gain;
}

void main() {
  vec2 w = uCam.xy + (uv - 0.5) * uCam.zw;
  vec3 c = texture(uSky, st).rgb;
  vec2 discDir = uDisc.xy - (uFarCam.xy + (uv - 0.5) * uFarCam.zw);
  float discNear = 1.0 / (1.0 + dot(discDir, discDir) / (uDisc.z * uDisc.z * 2.6));
  discDir = normalize(discDir + 0.001);

  // Silhouettes against the light: haze fills them, and their edges catch it.
  vec2 e = 2.6 / uBackCam.zw;
  // Slightly out of focus, so the drawn court in front stays the sharpest thing.
  vec4 back = texture(uBack, uv) * 0.28;
  for (int i = 0; i < 8; i++) { float a = float(i) * 0.7854; back += texture(uBack, uv + vec2(cos(a), sin(a)) * e) * 0.09; }
  vec2 slope = vec2(alphaAt(uBack, uv - vec2(e.x, 0.0)) - alphaAt(uBack, uv + vec2(e.x, 0.0)),
                    alphaAt(uBack, uv - vec2(0.0, e.y)) - alphaAt(uBack, uv + vec2(0.0, e.y)));
  vec3 mass = back.rgb + uFog * (0.1 + 0.2 * smoothstep(-200.0, 340.0, w.y)) * back.a;
  mass += uKey * back.a * clamp(dot(slope, discDir), 0.0, 1.0) * (0.04 + 0.16 * discNear);
  c = c * (1.0 - back.a) + mass;

  // Fog rolls along the floor and glows around every flame.
  float roll = noise(vec2(w.x * 0.011 + uTime * 0.16, w.y * 0.02 - uTime * 0.03)).x * 0.6
             + noise(vec2(w.x * 0.029 - uTime * 0.21, w.y * 0.045)).x * 0.4;
  float low = exp(-max(0.0, uFloor - w.y) / 74.0);
  float fog = clamp(low * (roll * 0.6 + 0.3), 0.0, 1.0);
  vec3 glow = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    vec4 l = uLight[i];
    if (l.w <= 0.0) continue;
    float r = length(w - l.xy) / l.z;
    glow += uLightColor[i] * l.w * exp(-r * 2.3);
  }
  c = mix(c, uFog * (0.55 + 0.35 * uHeat) + glow * 0.4, fog * 0.5);
  c += glow * (0.18 + 0.08 * roll) * 0.36;

  // The court, the dolls and the ball: ink drawings, lit.
  vec4 f = texture(uFront, uv);
  vec3 lit = f.rgb;
  if (f.a > 0.004) {
    vec3 albedo = f.rgb / f.a;
    vec2 n1 = 1.5 / uCam.zw, n2 = 4.5 / uCam.zw;
    vec2 edge = vec2(alphaAt(uFront, uv - vec2(n1.x, 0.0)) - alphaAt(uFront, uv + vec2(n1.x, 0.0)),
                     alphaAt(uFront, uv - vec2(0.0, n1.y)) - alphaAt(uFront, uv + vec2(0.0, n1.y)));
    vec2 round_ = vec2(alphaAt(uFront, uv - vec2(n2.x, 0.0)) - alphaAt(uFront, uv + vec2(n2.x, 0.0)),
                       alphaAt(uFront, uv - vec2(0.0, n2.y)) - alphaAt(uFront, uv + vec2(0.0, n2.y)));
    // Light from beyond an edge wraps it: the slope of alpha points into the drawing.
    vec2 out2 = -(edge + round_ * 0.8);
    out2 = -out2;
    vec3 sum = uAmbient;
    vec3 rim = uKey * clamp(dot(out2, discDir), 0.0, 1.0) * 0.85;
    for (int i = 0; i < 8; i++) {
      vec4 l = uLight[i];
      if (l.w <= 0.0) continue;
      vec2 d = l.xy - w;
      float r = length(d) / l.z, fall = l.w / (1.0 + r * r * 5.0);
      vec2 dir = d / max(length(d), 0.001);
      sum += uLightColor[i] * fall * (0.42 + 0.75 * clamp(dot(out2, dir), -0.4, 1.0));
      rim += uLightColor[i] * fall * clamp(dot(out2, dir), 0.0, 1.0) * 1.15;
    }
    lit = albedo * sum * f.a + rim * f.a * (0.22 + dot(albedo, vec3(0.33)));
  }
  c = c * (1.0 - f.a) + lit;

  // Wet stone mirrors whatever burns above it.
  float under = w.y - uFloor;
  if (under > 1.0) {
    float ripple = (noise(vec2(w.x * 0.05, w.y * 0.35 + uTime * 0.6)).x - 0.5) * (3.0 + under * 0.12);
    vec2 m = vec2(w.x + ripple, uFloor - under * 2.6);
    vec2 mv = toUv(m);
    if (mv.y > 0.0) {
      vec4 mf = texture(uFront, mv);
      vec3 mc = texture(uSky, vec2(mv.x, 1.0 - mv.y)).rgb * 0.5;
      mc = mix(mc, mf.rgb * (uAmbient + glow), mf.a);
      mc = heatOver(mc, mv, m, 0.85);
      float wet = (0.3 + 0.5 * noise(w * vec2(0.03, 0.12)).x) * exp(-under / 46.0);
      c += mc * wet * 0.62;
    }
    c += glow * exp(-under / 30.0) * 0.12;
  }

  c = heatOver(c, uv, w, 1.0);
  // A last thin veil in front of everything.
  c = mix(c, uFog * 0.7 + glow * 0.5, clamp(exp(-abs(under + 4.0) / 20.0) * (roll - 0.3) * 0.62, 0.0, 0.5));
  o = vec4(max(c, 0.0), 1.0);
}`;

/** Keep only what is bright enough to bloom. */
export const BRIGHT = `${HEAD}
uniform sampler2D uTex;
uniform vec2 uTexel;
void main() {
  vec3 c = vec3(0.0);
  for (int y = 0; y < 2; y++) for (int x = 0; x < 2; x++) c += texture(uTex, st + (vec2(x, y) - 0.5) * uTexel * 2.0).rgb;
  c *= 0.25;
  float l = max(c.r, max(c.g, c.b));
  o = vec4(c * smoothstep(0.8, 1.5, l), 1.0);
}`;

export const DOWN = `${HEAD}
uniform sampler2D uTex;
uniform vec2 uTexel;
void main() {
  vec3 c = texture(uTex, st).rgb * 4.0;
  c += texture(uTex, st + uTexel * vec2(1.0, 1.0)).rgb + texture(uTex, st + uTexel * vec2(-1.0, 1.0)).rgb;
  c += texture(uTex, st + uTexel * vec2(1.0, -1.0)).rgb + texture(uTex, st + uTexel * vec2(-1.0, -1.0)).rgb;
  o = vec4(c / 8.0, 1.0);
}`;

export const UP = `${HEAD}
uniform sampler2D uTex;
uniform vec2 uTexel;
uniform float uGain;
void main() {
  vec3 c = texture(uTex, st + uTexel * vec2(-1.0, 0.0)).rgb + texture(uTex, st + uTexel * vec2(1.0, 0.0)).rgb;
  c += texture(uTex, st + uTexel * vec2(0.0, 1.0)).rgb + texture(uTex, st + uTexel * vec2(0.0, -1.0)).rgb;
  c += (texture(uTex, st + uTexel * 0.6).rgb + texture(uTex, st - uTexel * 0.6).rgb
      + texture(uTex, st + uTexel * vec2(0.6, -0.6)).rgb + texture(uTex, st + uTexel * vec2(-0.6, 0.6)).rgb) * 2.0;
  o = vec4(c / 12.0 * uGain, 1.0);
}`;

/** Lens work: shock waves, bloom, colour, and the ink impact frame. */
export const FINAL = `${HEAD}
uniform sampler2D uScene;
uniform sampler2D uBloom;
uniform vec4 uCam;
uniform vec4 uWave[4];   // x, y, radius, strength
uniform vec4 uHaze;      // x, y, reach, strength
uniform float uSplit;
uniform float uHeat;
uniform float uFocus;
uniform float uLines;
uniform vec2 uLinesAt;
uniform float uImpact;
uniform vec3 uImpactColor;
uniform vec4 uFlash;
uniform float uDim;
uniform vec2 uRes;

vec2 toSt(vec2 w) { vec2 p = (w - uCam.xy) / uCam.zw + 0.5; return vec2(p.x, 1.0 - p.y); }

void main() {
  vec2 w = uCam.xy + (uv - 0.5) * uCam.zw;
  vec2 push = vec2(0.0);
  for (int i = 0; i < 4; i++) {
    vec4 q = uWave[i];
    if (q.w <= 0.0) continue;
    vec2 d = w - q.xy; float r = length(d), band = (r - q.z) / 34.0;
    push -= d / max(r, 1.0) * exp(-band * band) * q.w;
  }
  if (uHaze.w > 0.0) {
    float near = exp(-length(w - uHaze.xy) / uHaze.z * 2.4) * uHaze.w;
    push += (noise(w * 0.07 + vec2(0.0, uTime * 5.0)).xy - 0.5) * near * 7.0;
  }
  vec2 at = toSt(w + push);
  vec2 lens = st - 0.5;
  vec2 split = lens * dot(lens, lens) * (uSplit * 0.075) + lens * uSplit * 0.006;
  vec3 c = vec3(texture(uScene, at + split).r, texture(uScene, at).g, texture(uScene, at - split).b);
  c += texture(uBloom, at).rgb * 0.6;

  // Filmic shoulder, then a grade that runs from bruised violet to furnace red.
  c = c * (1.0 + c * 0.09) / (1.0 + c * 0.62);
  c = pow(c, vec3(0.94)) * 1.32;
  float luma = dot(c, vec3(0.3, 0.59, 0.11));
  c = mix(vec3(luma), c, 1.12 - 0.5 * uFocus);
  c += mix(vec3(0.018, 0.0, 0.034), vec3(0.05, 0.0, 0.004), uHeat) * (1.0 - luma);
  float corner = dot(lens * vec2(1.0, 1.12), lens * vec2(1.0, 1.12)) * 2.0;
  c *= 1.0 - smoothstep(0.24, 1.15, corner) * (0.72 + 0.28 * uFocus);
  float licks = noise(vec2(uv.x * 14.0, uv.y * 6.0 + uTime * 2.0)).x;
  c += vec3(1.0, 0.16, 0.03) * smoothstep(0.42, 1.0, corner + licks * 0.22) * smoothstep(0.4, 0.6, uHeat) * 0.1;

  if (uLines > 0.0) {
    vec2 q = w - uLinesAt; float r = length(q) / uCam.w, a = atan(q.y, q.x);
    float line = noise(vec2(a * 34.0, floor(uTime * 24.0) * 5.0)).x;
    float ink = smoothstep(0.6, 0.66, line) * smoothstep(0.24, 0.62, r - (line - 0.6) * 0.3);
    c = mix(c, vec3(0.015, 0.005, 0.02), ink * uLines);
  }
  if (uImpact > 0.0) {
    float l = dot(texture(uScene, at).rgb, vec3(0.5, 0.4, 0.2));
    vec3 two = l > 0.34 ? mix(vec3(0.97, 0.92, 0.8), uImpactColor, smoothstep(0.8, 0.5, l)) : vec3(0.02, 0.0, 0.03);
    c = mix(c, two, uImpact);
  }
  c = mix(c, uFlash.rgb, uFlash.a);
  c *= 1.0 - uDim;
  c += (noise(st * uRes * 0.7 + fract(uTime) * 91.0).x - 0.5) * 0.014;
  o = vec4(c, 1.0);
}`;
