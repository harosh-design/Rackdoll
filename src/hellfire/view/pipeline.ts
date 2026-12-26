import { BRIGHT, DOWN, FINAL, SCENE, SKY, UP, VERTEX } from './shaders';

/** Any uniform value: a number, a vector, or a flattened vector array. */
type Uniform = number | readonly number[] | Float32Array;
export type Uniforms = Record<string, Uniform>;

interface Program {
  handle: WebGLProgram;
  uniforms: Map<string, { location: WebGLUniformLocation; type: number; size: number }>;
}

interface Target {
  texture: WebGLTexture;
  buffer: WebGLFramebuffer;
  width: number;
  height: number;
}

export interface FrameLayers {
  back: HTMLCanvasElement;
  front: HTMLCanvasElement;
  field: HTMLCanvasElement;
}

/** The sky and the bloom are soft, so they are rendered small. */
const SKY_SCALE = 0.5;
const BLOOM_LEVELS = 5;

/**
 * Composites the drawn layers into the lit picture: sky, scene, bloom, lens.
 * Every layer keeps drawing with Canvas 2D; the GPU only lights and mixes them.
 */
export class Pipeline {
  private readonly programs: Record<'sky' | 'scene' | 'bright' | 'down' | 'up' | 'final', Program>;
  private readonly uploads = new Map<string, WebGLTexture>();
  private readonly noise: WebGLTexture;
  private targets: { sky: Target; scene: Target; bloom: Target[] } | null = null;
  private readonly format: { internal: number; type: number };
  private lost = false;

  /** Throws when WebGL 2 is not available. */
  constructor(readonly canvas: HTMLCanvasElement, private readonly gl = canvas.getContext('webgl2', {
    alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance',
  })!) {
    if (!gl) throw new Error('WebGL 2 is not available.');
    // High range keeps flames brighter than white, which is what makes them bloom.
    const float = gl.getExtension('EXT_color_buffer_float') ?? gl.getExtension('EXT_color_buffer_half_float');
    this.format = float ? { internal: gl.RGBA16F, type: gl.HALF_FLOAT } : { internal: gl.RGBA8, type: gl.UNSIGNED_BYTE };
    gl.getExtension('OES_texture_float_linear');
    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.programs = {
      sky: this.compile(SKY), scene: this.compile(SCENE), bright: this.compile(BRIGHT),
      down: this.compile(DOWN), up: this.compile(UP), final: this.compile(FINAL),
    };
    this.noise = this.makeNoise();
    canvas.addEventListener('webglcontextlost', event => { event.preventDefault(); this.lost = true; });
  }

  /** False once the browser has taken the context away. */
  get alive(): boolean { return !this.lost && !this.gl.isContextLost(); }

  resize(width: number, height: number): void {
    if (this.targets?.scene.width === width && this.targets.scene.height === height) return;
    this.canvas.width = width;
    this.canvas.height = height;
    if (this.targets) for (const target of [this.targets.sky, this.targets.scene, ...this.targets.bloom]) this.release(target);
    const bloom: Target[] = [];
    for (let i = 1; i <= BLOOM_LEVELS; i++) bloom.push(this.makeTarget(Math.max(2, width >> i), Math.max(2, height >> i)));
    this.targets = {
      sky: this.makeTarget(Math.max(2, Math.round(width * SKY_SCALE)), Math.max(2, Math.round(height * SKY_SCALE))),
      scene: this.makeTarget(width, height), bloom,
    };
  }

  render(layers: FrameLayers, shared: Uniforms, sky: Uniforms, scene: Uniforms, final: Uniforms): void {
    const { gl, targets } = this;
    if (!targets || !this.alive) return;
    gl.disable(gl.BLEND);
    this.draw(this.programs.sky, targets.sky, { ...shared, ...sky }, {});
    this.draw(this.programs.scene, targets.scene, { ...shared, ...scene }, {
      uSky: targets.sky.texture,
      uBack: this.upload('back', layers.back),
      uFront: this.upload('front', layers.front),
      uField: this.upload('field', layers.field),
    });
    const { bloom } = targets;
    this.draw(this.programs.bright, bloom[0], this.texel(targets.scene), { uTex: targets.scene.texture });
    for (let i = 1; i < bloom.length; i++) this.draw(this.programs.down, bloom[i], this.texel(bloom[i - 1]), { uTex: bloom[i - 1].texture });
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    for (let i = bloom.length - 1; i > 0; i--) {
      this.draw(this.programs.up, bloom[i - 1], { ...this.texel(bloom[i]), uGain: 0.82 }, { uTex: bloom[i].texture });
    }
    gl.disable(gl.BLEND);
    this.draw(this.programs.final, null, { ...shared, ...final, uRes: [this.canvas.width, this.canvas.height] }, {
      uScene: targets.scene.texture, uBloom: bloom[0].texture,
    });
  }

  private texel(target: Target): Uniforms { return { uTexel: [1 / target.width, 1 / target.height], uTime: 0 }; }

  private draw(program: Program, target: Target | null, values: Uniforms, textures: Record<string, WebGLTexture>): void {
    const { gl } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target?.buffer ?? null);
    gl.viewport(0, 0, target?.width ?? this.canvas.width, target?.height ?? this.canvas.height);
    gl.useProgram(program.handle);
    let unit = 0;
    for (const [name, texture] of Object.entries({ ...textures, uNoise: this.noise })) {
      const uniform = program.uniforms.get(name);
      if (!uniform) continue;
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.uniform1i(uniform.location, unit++);
    }
    for (const [name, value] of Object.entries(values)) this.set(program, name, value);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private set(program: Program, name: string, value: Uniform): void {
    const { gl } = this;
    const uniform = program.uniforms.get(name);
    if (!uniform) return;
    const { location, type } = uniform;
    if (typeof value === 'number') {
      if (type === gl.INT) gl.uniform1i(location, value); else gl.uniform1f(location, value);
    } else if (type === gl.FLOAT_VEC2) gl.uniform2fv(location, value as number[]);
    else if (type === gl.FLOAT_VEC3) gl.uniform3fv(location, value as number[]);
    else if (type === gl.FLOAT_VEC4) gl.uniform4fv(location, value as number[]);
  }

  private upload(name: string, source: HTMLCanvasElement): WebGLTexture {
    const { gl } = this;
    let texture = this.uploads.get(name);
    if (!texture) {
      texture = gl.createTexture()!;
      this.uploads.set(name, texture);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      this.filter(gl.CLAMP_TO_EDGE);
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    return texture;
  }

  private filter(wrap: number): void {
    const { gl } = this;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
  }

  private makeTarget(width: number, height: number): Target {
    const { gl } = this;
    const texture = gl.createTexture()!, buffer = gl.createFramebuffer()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, this.format.internal, width, height, 0, gl.RGBA, this.format.type, null);
    this.filter(gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    return { texture, buffer, width, height };
  }

  private release(target: Target): void {
    this.gl.deleteTexture(target.texture);
    this.gl.deleteFramebuffer(target.buffer);
  }

  /** Four independent channels of random texels; the shaders smooth between them. */
  private makeNoise(): WebGLTexture {
    const { gl } = this;
    const size = 256, data = new Uint8Array(size * size * 4);
    let seed = 0x1f123bb5;
    for (let i = 0; i < data.length; i++) {
      seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
      data[i] = seed & 255;
    }
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    this.filter(gl.REPEAT);
    return texture;
  }

  private compile(fragment: string): Program {
    const { gl } = this;
    const handle = gl.createProgram()!;
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
        throw new Error('Shader failed to compile: ' + gl.getShaderInfoLog(shader));
      }
      gl.attachShader(handle, shader);
    }
    gl.bindAttribLocation(handle, 0, 'a');
    gl.linkProgram(handle);
    if (!gl.getProgramParameter(handle, gl.LINK_STATUS) && !gl.isContextLost()) {
      throw new Error('Shader failed to link: ' + gl.getProgramInfoLog(handle));
    }
    const uniforms: Program['uniforms'] = new Map();
    const count = gl.getProgramParameter(handle, gl.ACTIVE_UNIFORMS) as number;
    for (let i = 0; i < count; i++) {
      const info = gl.getActiveUniform(handle, i)!;
      const name = info.name.replace('[0]', '');
      uniforms.set(name, { location: gl.getUniformLocation(handle, info.name)!, type: info.type, size: info.size });
    }
    return { handle, uniforms };
  }
}
