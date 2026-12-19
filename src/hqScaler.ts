/**
 * Real-time GPU-accelerated Wide-Neighborhood (up to 8px in all 4 directions)
 * Edge-Directed Curve Interpolation upscaler for transforming low-resolution MSX
 * pixel art (256x192 / 256x212 / 512x212) into smooth, continuous curves.
 *
 * Traces horizontal and vertical color boundaries up to 8 pixels in each direction
 * (up to 17-pixel spans) to reconstruct:
 *  - Smooth quadratic arcs (U-curves) on circles, ellipses, and rounded shapes
 *  - Continuous slopes from 1:1 (45°) down to 8:1 (~7°) without stair-stepping
 *  - C1-tangent curve-to-flat transitions with zero kinks or halos
 *  - Connected 1px diagonal strokes and glyphs while preserving checkerboards & 90° corners
 *
 * Performance architecture:
 *  - Renders directly to a dedicated WebGL canvas mounted behind the 2D overlay canvas
 *    (eliminating WebGL->Canvas2D GPU readback/sync stalls).
 *  - Uploads raw Uint8Array/Uint8ClampedArray framebuffers via texSubImage2D (zero texture
 *    reallocation and zero intermediate putImageData).
 *  - Skips texture upload and shader execution completely when the frame hash & size match.
 *  - Caps shader fill-rate at 1280x960 (5x native MSX) and lets the browser GPU compositor
 *    scale to larger/Retina displays.
 *  - Shader uses exact mathematical early-reject (vDist > 0.5 + aa skips ~50% of edge scans),
 *    fast RGB exact-match path, and hardware texture clamping.
 */

const VERT_SRC = `
attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

// Optimized 8-pixel-radius 4-direction contour-tracing curve interpolation shader.
// Keeps all color math in normalized [0, 1] RGB/YUV space to prevent FP16 overflow on mobile GPUs.
const FRAG_SRC = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif

uniform sampler2D u_tex;
uniform vec2 u_texSize;
uniform vec2 u_outSize;
varying vec2 v_uv;

const float EQ_THRESH = 0.18;
const int MAX_SCAN = 8;

// Linear RGB->YUV difference check with 2-cycle fast path for exact MSX palette matches.
bool eq(vec3 a, vec3 b) {
  vec3 d = a - b;
  vec3 ad = abs(d);
  if (ad.r + ad.g + ad.b < 0.004) {
    return true;
  }
  float dy = 0.299 * d.r + 0.587 * d.g + 0.114 * d.b;
  float du = 0.492 * (d.b - dy);
  float dv = 0.877 * (d.r - dy);
  return abs(dy) * 48.0 + abs(du) * 7.0 + abs(dv) * 6.0 < EQ_THRESH;
}

// Relies on GL_CLAMP_TO_EDGE + GL_NEAREST hardware clamping (no software clamp per fetch).
vec3 samplePx(vec2 tc, vec2 stepPx, vec2 offset) {
  return texture2D(u_tex, tc + offset * stepPx).rgb;
}

// Resolves an X-crossing between E and N at step offset \`k * dir\`:
//   (k*dir, 0) ≈ N, ((k-1)*dir, 0) ≈ E
//   (k*dir, normal) ≈ E, ((k-1)*dir, normal) ≈ N
// Counts support in the 8 orthogonal neighbors of the 2x2 crossing block:
//   - Rarer color (thin foreground stroke / glyph) wins and connects diagonally.
//   - Tied counts (checkerboard dither) return 0.0 to avoid smearing.
float resolveXCrossing(
  vec2 tc,
  vec2 stepPx,
  vec2 dir,
  vec2 normalDir,
  float k,
  vec3 E,
  vec3 N
) {
  vec2 base0 = dir * k;
  vec2 base1 = dir * (k - 1.0);
  float cntE = 0.0;
  float cntN = 0.0;

  vec3 s0 = samplePx(tc, stepPx, base0 - normalDir);
  vec3 s1 = samplePx(tc, stepPx, base1 - normalDir);
  vec3 s2 = samplePx(tc, stepPx, base0 + 2.0 * normalDir);
  vec3 s3 = samplePx(tc, stepPx, base1 + 2.0 * normalDir);
  vec3 s4 = samplePx(tc, stepPx, base0 + dir);
  vec3 s5 = samplePx(tc, stepPx, base0 + dir + normalDir);
  vec3 s6 = samplePx(tc, stepPx, base1 - dir);
  vec3 s7 = samplePx(tc, stepPx, base1 - dir + normalDir);

  cntE += float(eq(E, s0)) + float(eq(E, s1)) + float(eq(E, s2)) + float(eq(E, s3));
  cntE += float(eq(E, s4)) + float(eq(E, s5)) + float(eq(E, s6)) + float(eq(E, s7));

  cntN += float(eq(N, s0)) + float(eq(N, s1)) + float(eq(N, s2)) + float(eq(N, s3));
  cntN += float(eq(N, s4)) + float(eq(N, s5)) + float(eq(N, s6)) + float(eq(N, s7));

  if (cntE < cntN) {
    return -1.0;
  }
  if (cntN < cntE) {
    return 1.0;
  }
  return 0.0;
}

// Scans along \`dir\` (up to MAX_SCAN = 8 pixels) along the edge between E and N.
// Returns vec2(runLength, endType), where endType is:
//   +1.0: edge steps into E (N curves into E)
//   -1.0: edge steps into N (E curves into N)
//    0.0: straight continuation / 90-degree wall / checkerboard tie
vec2 scanEdgeDir(
  vec2 tc,
  vec2 stepPx,
  vec2 dir,
  vec2 normalDir,
  vec3 E,
  vec3 N
) {
  float runLen = 0.0;
  float endType = 0.0;

  for (int i = 1; i <= MAX_SCAN; i++) {
    float kf = float(i);
    vec2 pEOff = dir * kf;
    vec2 pNOff = pEOff + normalDir;

    vec3 pE = samplePx(tc, stepPx, pEOff);
    vec3 pN = samplePx(tc, stepPx, pNOff);

    bool sameE = eq(E, pE);
    bool sameN = eq(N, pN);

    if (sameE && sameN) {
      runLen += 1.0;
      continue;
    }

    bool pEisN = eq(N, pE);
    bool pNisE = eq(E, pN);

    if (pEisN && pNisE) {
      endType = resolveXCrossing(tc, stepPx, dir, normalDir, kf, E, N);
    } else if (pEisN && !pNisE) {
      // Confirm diagonal/curve continuation behind pE (keeps 90-degree corners crisp)
      // and forward continuation of N (keeps 1px font serifs / T-caps crisp)
      vec3 backC = samplePx(tc, stepPx, pEOff - normalDir);
      if (eq(E, backC)) {
        vec3 nextE = samplePx(tc, stepPx, pEOff + dir);
        vec3 nextN = samplePx(tc, stepPx, pNOff + dir);
        if (eq(N, nextE) || eq(N, nextN)) {
          endType = 1.0;
        }
      }
    } else if (pNisE && !pEisN) {
      endType = -1.0;
    }
    break;
  }

  return vec2(runLen, endType);
}

// Evaluates one cardinal edge of pixel E (neighbor N at +normalDir).
// uPos in [0, 1] is the subpixel coordinate along +axisDir.
// vDist in [0, 1] is the subpixel distance from the edge into E (0 at edge, 1 opposite).
// Returns vec4(blendColor.rgb, blendWeight).
vec4 evalEdge(
  vec2 tc,
  vec2 stepPx,
  vec2 axisDir,
  vec2 normalDir,
  float uPos,
  float vDist,
  vec3 E,
  vec3 N,
  float aa
) {
  // Exact mathematical early-reject: maximum curve intrusion h <= 0.5, so any fragment
  // with vDist > 0.5 + aa is guaranteed to yield w == 0.0 (eliminates ~50% of edge scans).
  if (vDist > 0.5 + aa || eq(E, N)) {
    return vec4(E, 0.0);
  }

  vec2 negScan = scanEdgeDir(tc, stepPx, -axisDir, normalDir, E, N);
  vec2 posScan = scanEdgeDir(tc, stepPx,  axisDir, normalDir, E, N);

  float runNeg = negScan.x;
  float endNeg = negScan.y;
  float runPos = posScan.x;
  float endPos = posScan.y;

  // Quick reject when neither end curves into E
  if (endNeg <= 0.5 && endPos <= 0.5) {
    return vec4(E, 0.0);
  }

  float spanW = runNeg + runPos + 1.0;
  float u = (runNeg + uPos) / spanW;

  float h = 0.0;
  float slope = 0.0;
  bool isSSlope = false;

  if (endNeg > 0.5 && endPos > 0.5) {
    // Convex U-arch (top/bottom/sides of circles, ellipses, rounded contours)
    float t = 2.0 * u - 1.0;
    h = 0.5 * t * t;
    slope = (2.0 * t) / spanW;
  } else if (endNeg > 0.5 && endPos < -0.5) {
    // Monotonic S-slope descending from neg side to pos side
    h = 0.5 - u;
    slope = -1.0 / spanW;
    isSSlope = true;
  } else if (endNeg < -0.5 && endPos > 0.5) {
    // Monotonic S-slope ascending from neg side to pos side
    h = u - 0.5;
    slope = 1.0 / spanW;
    isSSlope = true;
  } else if (endNeg > 0.5) {
    // One-sided curve from neg step smoothly tangent to flat edge on pos side
    float t = 1.0 - u;
    h = 0.5 * t * t;
    slope = -t / spanW;
  } else if (endPos > 0.5) {
    // One-sided curve smoothly tangent to flat edge on neg side into pos step
    h = 0.5 * u * u;
    slope = u / spanW;
  }

  float invLen = inversesqrt(1.0 + slope * slope);
  float signedDist = (h - vDist) * invLen;

  float w = 0.0;
  if (isSSlope) {
    // Centered AA across the full S-slope so E and N meet seamlessly at h = 0
    w = smoothstep(-aa, aa, signedDist);
  } else {
    // Ramp AA shift smoothly to 0 as h -> 0 so curves merge into flat edges with zero seam
    float aaShift = min(aa, max(h, 0.0));
    w = smoothstep(0.0, 2.0 * aa, signedDist + aaShift);
  }

  return vec4(N, w);
}

void main() {
  vec2 stepPx = 1.0 / u_texSize;
  vec2 pos = v_uv * u_texSize;
  vec2 fp = fract(pos);
  vec2 tc = (floor(pos) + 0.5) * stepPx;

  vec3 E = samplePx(tc, stepPx, vec2( 0.0,  0.0));
  vec3 B = samplePx(tc, stepPx, vec2( 0.0, -1.0));
  vec3 H = samplePx(tc, stepPx, vec2( 0.0,  1.0));
  vec3 D = samplePx(tc, stepPx, vec2(-1.0,  0.0));
  vec3 F = samplePx(tc, stepPx, vec2( 1.0,  0.0));

  // Fast early-out for flat interior/background pixels (only 5 texture fetches)
  if (eq(E, B) && eq(E, H) && eq(E, D) && eq(E, F)) {
    gl_FragColor = vec4(E, 1.0);
    return;
  }

  vec2 scaleFactor = max(u_outSize / u_texSize, vec2(1.0));
  float aaHorizEdge = clamp(0.65 / scaleFactor.y, 0.10, 0.28);
  float aaVertEdge  = clamp(0.65 / scaleFactor.x, 0.10, 0.28);

  // Evaluate active cardinal edges (early-out once fully blended)
  vec4 best = evalEdge(tc, stepPx, vec2(1.0, 0.0), vec2( 0.0,  1.0), fp.x, 1.0 - fp.y, E, H, aaHorizEdge);
  if (best.a < 0.995) {
    vec4 eTop = evalEdge(tc, stepPx, vec2(1.0, 0.0), vec2( 0.0, -1.0), fp.x, fp.y, E, B, aaHorizEdge);
    if (eTop.a > best.a) best = eTop;
  }
  if (best.a < 0.995) {
    vec4 eRight = evalEdge(tc, stepPx, vec2(0.0, 1.0), vec2( 1.0,  0.0), fp.y, 1.0 - fp.x, E, F, aaVertEdge);
    if (eRight.a > best.a) best = eRight;
  }
  if (best.a < 0.995) {
    vec4 eLeft = evalEdge(tc, stepPx, vec2(0.0, 1.0), vec2(-1.0,  0.0), fp.y, fp.x, E, D, aaVertEdge);
    if (eLeft.a > best.a) best = eLeft;
  }

  vec3 outColor = mix(E, best.rgb, best.a);
  gl_FragColor = vec4(outColor, 1.0);
}
`;

// Cap GPU curve-shader output at 1280x960 (5x native MSX 256x192) to keep fill-rate
// locked at 60fps on integrated/mobile GPUs; larger viewports scale cleanly via 2D blit.
const MAX_GL_W = 1280;
const MAX_GL_H = 960;

export class HqCurveScaler {
  private glCanvas: HTMLCanvasElement;
  private gl: WebGLRenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private tex: WebGLTexture | null = null;
  private uTexSizeLoc: WebGLUniformLocation | null = null;
  private uOutSizeLoc: WebGLUniformLocation | null = null;
  private contextLost = false;
  private webglFailed = false;
  private firstFrameVerified = false;

  // Texture & frame cache state to avoid redundant GPU uploads and shader passes
  private texW = 0;
  private texH = 0;
  private lastUniformTexW = 0;
  private lastUniformTexH = 0;
  private lastUniformOutW = 0;
  private lastUniformOutH = 0;
  private lastRenderedHash = 0;
  private lastRenderedSrcW = 0;
  private lastRenderedSrcH = 0;
  private lastRenderedGlW = 0;
  private lastRenderedGlH = 0;
  private hasValidFrame = false;
  public onContextStateChange: ((active: boolean) => void) | null = null;

  constructor() {
    this.glCanvas = document.createElement('canvas');
    this.glCanvas.width = 512;
    this.glCanvas.height = 384;
    this.glCanvas.setAttribute('aria-hidden', 'true');

    this.glCanvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
      this.invalidateCache();
      this.onContextStateChange?.(false);
    });
    this.glCanvas.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
      this.webglFailed = false;
      this.initGl();
      this.invalidateCache();
      this.onContextStateChange?.(this.isWebGlActive());
    });

    this.initGl();
  }

  private disableWebGl(): void {
    this.webglFailed = true;
    this.gl = null;
    this.program = null;
    this.tex = null;
    this.uTexSizeLoc = null;
    this.uOutSizeLoc = null;
    this.firstFrameVerified = false;
    this.invalidateCache();
  }

  private verifyWebGlPipeline(gl: WebGLRenderingContext): boolean {
    try {
      this.glCanvas.width = 8;
      this.glCanvas.height = 8;
      gl.viewport(0, 0, 8, 8);
      gl.useProgram(this.program);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.tex);

      // Two-color 4x4 split pattern: top 2 rows (64,192,128), bottom 2 rows (32,64,224).
      // Exercises both interior fast-path and edge-tracing branches in FRAG_SRC.
      const testPixels = new Uint8Array(4 * 4 * 4);
      for (let y = 0; y < 4; y++) {
        for (let x = 0; x < 4; x++) {
          const i = (y * 4 + x) * 4;
          if (y < 2) {
            testPixels[i] = 64;
            testPixels[i + 1] = 192;
            testPixels[i + 2] = 128;
            testPixels[i + 3] = 255;
          } else {
            testPixels[i] = 32;
            testPixels[i + 1] = 64;
            testPixels[i + 2] = 224;
            testPixels[i + 3] = 255;
          }
        }
      }

      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        4,
        4,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        testPixels
      );
      if (this.uTexSizeLoc) gl.uniform2f(this.uTexSizeLoc, 4, 4);
      if (this.uOutSizeLoc) gl.uniform2f(this.uOutSizeLoc, 8, 8);
      gl.drawArrays(gl.TRIANGLES, 0, 6);

      if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) {
        return false;
      }

      const topPx = new Uint8Array(4);
      const botPx = new Uint8Array(4);
      // WebGL readPixels origin is bottom-left: y=6 samples top half, y=1 samples bottom half
      gl.readPixels(4, 6, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, topPx);
      gl.readPixels(4, 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, botPx);

      const topOk =
        Math.abs(topPx[0] - 64) <= 16 &&
        Math.abs(topPx[1] - 192) <= 16 &&
        Math.abs(topPx[2] - 128) <= 16 &&
        topPx[3] >= 250;
      const botOk =
        Math.abs(botPx[0] - 32) <= 16 &&
        Math.abs(botPx[1] - 64) <= 16 &&
        Math.abs(botPx[2] - 224) <= 16 &&
        botPx[3] >= 250;

      if (!topOk || !botOk) {
        return false;
      }

      // Also verify that the browser's WebGL -> Canvas2D drawImage bridge transfers real pixels
      // (catches GPU drivers / browsers where readPixels works but drawImage(glCanvas) outputs blank).
      const probe2d = document.createElement('canvas');
      probe2d.width = 8;
      probe2d.height = 8;
      const pctx = probe2d.getContext('2d', { willReadFrequently: true });
      if (pctx) {
        pctx.clearRect(0, 0, 8, 8);
        pctx.drawImage(this.glCanvas, 0, 0, 8, 8);
        const blitTop = pctx.getImageData(4, 1, 1, 1).data;
        const blitBot = pctx.getImageData(4, 6, 1, 1).data;
        const blitTopOk =
          Math.abs(blitTop[0] - 64) <= 20 &&
          Math.abs(blitTop[1] - 192) <= 20 &&
          Math.abs(blitTop[2] - 128) <= 20 &&
          blitTop[3] >= 250;
        const blitBotOk =
          Math.abs(blitBot[0] - 32) <= 20 &&
          Math.abs(blitBot[1] - 64) <= 20 &&
          Math.abs(blitBot[2] - 224) <= 20 &&
          blitBot[3] >= 250;
        if (!blitTopOk || !blitBotOk) {
          return false;
        }
      }

      return true;
    } catch {
      return false;
    }
  }

  private initGl(): void {
    try {
      const gl = this.glCanvas.getContext('webgl', {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        // Keep last rendered offscreen GPU frame intact when reusing cached frame hashes
        preserveDrawingBuffer: true,
        powerPreference: 'high-performance',
      });
      if (!gl || gl.isContextLost()) {
        this.disableWebGl();
        return;
      }

      const vs = this.compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
      const fs = this.compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
      if (!vs || !fs) {
        this.disableWebGl();
        return;
      }

      const prog = gl.createProgram();
      if (!prog) {
        this.disableWebGl();
        return;
      }
      gl.attachShader(prog, vs);
      gl.attachShader(prog, fs);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        gl.deleteProgram(prog);
        this.disableWebGl();
        return;
      }

      const buf = gl.createBuffer();
      if (!buf) {
        gl.deleteProgram(prog);
        this.disableWebGl();
        return;
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
        gl.STATIC_DRAW
      );

      gl.useProgram(prog);
      const posLoc = gl.getAttribLocation(prog, 'a_pos');
      if (posLoc < 0) {
        gl.deleteProgram(prog);
        this.disableWebGl();
        return;
      }
      gl.enableVertexAttribArray(posLoc);
      gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      gl.disable(gl.CULL_FACE);
      gl.disable(gl.SCISSOR_TEST);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

      const tex = gl.createTexture();
      if (!tex) {
        gl.deleteProgram(prog);
        this.disableWebGl();
        return;
      }
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

      const uTexLoc = gl.getUniformLocation(prog, 'u_tex');
      if (uTexLoc) gl.uniform1i(uTexLoc, 0);

      this.gl = gl;
      this.program = prog;
      this.tex = tex;
      this.uTexSizeLoc = gl.getUniformLocation(prog, 'u_texSize');
      this.uOutSizeLoc = gl.getUniformLocation(prog, 'u_outSize');

      if (!this.verifyWebGlPipeline(gl)) {
        this.disableWebGl();
        return;
      }

      this.webglFailed = false;
      this.firstFrameVerified = false;
      this.texW = 0;
      this.texH = 0;
      this.lastUniformTexW = 0;
      this.lastUniformTexH = 0;
      this.lastUniformOutW = 0;
      this.lastUniformOutH = 0;
    } catch {
      this.disableWebGl();
    }
  }

  private compileShader(
    gl: WebGLRenderingContext,
    type: number,
    src: string
  ): WebGLShader | null {
    const sh = gl.createShader(type);
    if (!sh) return null;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  }

  public isWebGlActive(): boolean {
    if (this.webglFailed || !this.gl || this.contextLost) return false;
    if (this.gl.isContextLost()) {
      this.contextLost = true;
      this.invalidateCache();
      return false;
    }
    return true;
  }

  public invalidateCache(): void {
    this.hasValidFrame = false;
    this.lastRenderedHash = 0;
    this.lastRenderedSrcW = 0;
    this.lastRenderedSrcH = 0;
    this.lastRenderedGlW = 0;
    this.lastRenderedGlH = 0;
  }

  private computeGlSize(dstW: number, dstH: number): { glW: number; glH: number } {
    let glW = Math.max(256, Math.round(dstW));
    let glH = Math.max(192, Math.round(dstH));
    if (glW > MAX_GL_W || glH > MAX_GL_H) {
      const scale = Math.min(MAX_GL_W / glW, MAX_GL_H / glH);
      glW = Math.max(256, Math.round(glW * scale));
      glH = Math.max(192, Math.round(glH * scale));
    }
    return { glW, glH };
  }

  private prepareDraw(srcW: number, srcH: number, glW: number, glH: number): WebGLRenderingContext | null {
    const gl = this.gl;
    if (!gl || !this.program || !this.tex || this.contextLost || this.webglFailed) return null;

    if (this.glCanvas.width !== glW || this.glCanvas.height !== glH) {
      this.glCanvas.width = glW;
      this.glCanvas.height = glH;
      this.lastUniformOutW = 0;
      this.lastUniformOutH = 0;
      this.hasValidFrame = false;
    }

    gl.viewport(0, 0, glW, glH);
    gl.useProgram(this.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);

    if (this.uTexSizeLoc && (this.lastUniformTexW !== srcW || this.lastUniformTexH !== srcH)) {
      gl.uniform2f(this.uTexSizeLoc, srcW, srcH);
      this.lastUniformTexW = srcW;
      this.lastUniformTexH = srcH;
    }
    if (this.uOutSizeLoc && (this.lastUniformOutW !== glW || this.lastUniformOutH !== glH)) {
      gl.uniform2f(this.uOutSizeLoc, glW, glH);
      this.lastUniformOutW = glW;
      this.lastUniformOutH = glH;
    }

    return gl;
  }

  /**
   * Renders raw RGBA pixel data onto the offscreen WebGL canvas using texSubImage2D.
   * Skips both GPU upload and shader pass if `frameHash` and dimensions match the last frame.
   */
  public renderPixels(
    pixels: Uint8Array | Uint8ClampedArray,
    srcW: number,
    srcH: number,
    dstW: number,
    dstH: number,
    frameHash: number
  ): boolean {
    if (srcW <= 0 || srcH <= 0 || dstW <= 0 || dstH <= 0) return false;
    if (!this.isWebGlActive()) return false;

    const { glW, glH } = this.computeGlSize(dstW, dstH);
    if (
      this.hasValidFrame &&
      frameHash === this.lastRenderedHash &&
      srcW === this.lastRenderedSrcW &&
      srcH === this.lastRenderedSrcH &&
      glW === this.lastRenderedGlW &&
      glH === this.lastRenderedGlH
    ) {
      return true;
    }

    const gl = this.prepareDraw(srcW, srcH, glW, glH);
    if (!gl) return false;

    try {
      const uploadView =
        pixels instanceof Uint8Array
          ? pixels
          : new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength);

      if (this.texW === srcW && this.texH === srcH) {
        gl.texSubImage2D(
          gl.TEXTURE_2D,
          0,
          0,
          0,
          srcW,
          srcH,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          uploadView
        );
      } else {
        gl.texImage2D(
          gl.TEXTURE_2D,
          0,
          gl.RGBA,
          srcW,
          srcH,
          0,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          uploadView
        );
        this.texW = srcW;
        this.texH = srcH;
      }

      gl.drawArrays(gl.TRIANGLES, 0, 6);
      if (gl.isContextLost()) {
        this.contextLost = true;
        this.invalidateCache();
        return false;
      }
      if (!this.firstFrameVerified) {
        if (gl.getError() !== gl.NO_ERROR) {
          this.disableWebGl();
          return false;
        }
        this.firstFrameVerified = true;
      }
    } catch {
      this.disableWebGl();
      return false;
    }

    this.hasValidFrame = true;
    this.lastRenderedHash = frameHash;
    this.lastRenderedSrcW = srcW;
    this.lastRenderedSrcH = srcH;
    this.lastRenderedGlW = glW;
    this.lastRenderedGlH = glH;
    return true;
  }

  /**
   * Renders raw RGBA pixels through the offscreen WebGL curve shader and blits the result
   * directly onto a single visible 2D canvas context. Returns false on any WebGL/blit failure
   * so callers can immediately fall back to pure Canvas 2D upscaling.
   */
  public renderTo2D(
    pixels: Uint8Array | Uint8ClampedArray,
    srcW: number,
    srcH: number,
    dstCtx: CanvasRenderingContext2D,
    dstW: number,
    dstH: number,
    frameHash: number
  ): boolean {
    if (!this.renderPixels(pixels, srcW, srcH, dstW, dstH, frameHash)) {
      return false;
    }
    try {
      dstCtx.save();
      dstCtx.imageSmoothingEnabled = true;
      dstCtx.imageSmoothingQuality = 'high';
      dstCtx.drawImage(this.glCanvas, 0, 0, dstW, dstH);
      dstCtx.restore();
      return true;
    } catch {
      this.disableWebGl();
      return false;
    }
  }

  /**
   * Pure Canvas 2D fallback: upscales `src` onto a 2D canvas context when WebGL is unavailable.
   */
  public upscaleTo(
    src: HTMLCanvasElement,
    dstCtx: CanvasRenderingContext2D,
    dstW: number,
    dstH: number
  ): void {
    if (src.width <= 0 || src.height <= 0 || dstW <= 0 || dstH <= 0) {
      return;
    }
    dstCtx.save();
    dstCtx.imageSmoothingEnabled = true;
    dstCtx.imageSmoothingQuality = 'high';
    dstCtx.drawImage(src, 0, 0, dstW, dstH);
    dstCtx.restore();
  }
}
