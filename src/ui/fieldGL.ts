// WebGL2 renderer for scalar fields on the triangular mesh (Gouraud + colormap LUT).
import type { Colormap } from '../app/store';
import { colormapTexture } from './colormaps';

const VS = `#version 300 es
in vec2 aPos;
in float aVal;
uniform vec4 uXf; // sx, sy, ox, oy : clip = pos*s + o
out float vVal;
void main() {
  vVal = aVal;
  gl_Position = vec4(aPos * uXf.xy + uXf.zw, 0.0, 1.0);
}`;

const FS = `#version 300 es
precision highp float;
in float vVal;
uniform sampler2D uLut;
uniform vec2 uRange;
uniform float uBands;
out vec4 frag;
void main() {
  float t = clamp((vVal - uRange.x) / (uRange.y - uRange.x), 0.0, 1.0);
  if (uBands > 0.5) t = (floor(t * uBands) + 0.5) / uBands;
  frag = vec4(texture(uLut, vec2(t, 0.5)).rgb, 1.0);
}`;

export class FieldGL {
  readonly canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext | null;
  private prog: WebGLProgram | null = null;
  private posBuf: WebGLBuffer | null = null;
  private valBuf: WebGLBuffer | null = null;
  private idxBuf: WebGLBuffer | null = null;
  private lut: WebGLTexture | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private nIdx = 0;
  private origin: [number, number] = [0, 0];
  private lutName = '';
  ok = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.gl = canvas.getContext('webgl2', { antialias: true, premultipliedAlpha: false, preserveDrawingBuffer: true });
    if (!this.gl) return;
    const gl = this.gl;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
      return s;
    };
    const p = gl.createProgram()!;
    gl.attachShader(p, sh(gl.VERTEX_SHADER, VS));
    gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
    this.prog = p;
    this.posBuf = gl.createBuffer();
    this.valBuf = gl.createBuffer();
    this.idxBuf = gl.createBuffer();
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuf);
    const lp = gl.getAttribLocation(p, 'aPos');
    gl.enableVertexAttribArray(lp);
    gl.vertexAttribPointer(lp, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.valBuf);
    const lv = gl.getAttribLocation(p, 'aVal');
    gl.enableVertexAttribArray(lv);
    gl.vertexAttribPointer(lv, 1, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.idxBuf);
    gl.bindVertexArray(null);
    this.lut = gl.createTexture();
    this.ok = true;
  }

  setMesh(xy: Float32Array, tri: Uint32Array, origin: [number, number]): void {
    const gl = this.gl;
    if (!gl) return;
    // positions relative to an origin to keep float32 precision
    this.origin = origin;
    const rel = new Float32Array(xy.length);
    for (let i = 0; i < xy.length; i += 2) {
      rel[i] = xy[i] - origin[0];
      rel[i + 1] = xy[i + 1] - origin[1];
    }
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.posBuf);
    gl.bufferData(gl.ARRAY_BUFFER, rel, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.idxBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, tri, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    this.nIdx = tri.length;
  }

  setValues(v: Float32Array): void {
    const gl = this.gl;
    if (!gl) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.valBuf);
    gl.bufferData(gl.ARRAY_BUFFER, v, gl.DYNAMIC_DRAW);
  }

  setColormap(name: Colormap | 'diverging'): void {
    const gl = this.gl;
    if (!gl || name === this.lutName) return;
    this.lutName = name;
    gl.bindTexture(gl.TEXTURE_2D, this.lut);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, colormapTexture(name));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  resize(w: number, h: number, dpr: number): void {
    const W = Math.round(w * dpr), H = Math.round(h * dpr);
    if (this.canvas.width !== W || this.canvas.height !== H) {
      this.canvas.width = W;
      this.canvas.height = H;
    }
  }

  /**
   * Draw. The view maps world (mm) to CSS pixels: px = (x - cx)*scale + w/2, py = h/2 - (y - cy)*scale.
   */
  draw(view: { cx: number; cy: number; scale: number; w: number; h: number }, range: [number, number], bands = 0): void {
    const gl = this.gl;
    if (!gl || !this.prog) return;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!this.nIdx) return;
    gl.useProgram(this.prog);
    const sx = (2 * view.scale) / view.w;
    const sy = (2 * view.scale) / view.h;
    const ox = (this.origin[0] - view.cx) * sx;
    const oy = (this.origin[1] - view.cy) * sy;
    gl.uniform4f(gl.getUniformLocation(this.prog, 'uXf'), sx, sy, ox, oy);
    gl.uniform2f(gl.getUniformLocation(this.prog, 'uRange'), range[0], range[1] > range[0] ? range[1] : range[0] + 1e-9);
    gl.uniform1f(gl.getUniformLocation(this.prog, 'uBands'), bands);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.lut);
    gl.uniform1i(gl.getUniformLocation(this.prog, 'uLut'), 0);
    gl.bindVertexArray(this.vao);
    gl.drawElements(gl.TRIANGLES, this.nIdx, gl.UNSIGNED_INT, 0);
    gl.bindVertexArray(null);
  }

  clear(): void {
    const gl = this.gl;
    if (!gl) return;
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }
}
