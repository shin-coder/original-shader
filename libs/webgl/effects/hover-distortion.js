'use strict';

/*
 * hover-distortion — 流体シミュレーションによる液状の歪み
 * 使い方: <img src="photo.jpg" data-hover-distortion>
 * カーソルの動きを速度場に注入し、簡易 Navier-Stokes
 * (スプラット → 発散 → 圧力ヤコビ反復 → 勾配減算 → 移流) で解いた
 * 流れ場で像を引きずる。カーソルが止まると流れが減衰し、像が戻る。
 * 浮動小数テクスチャが使えない環境では素の <img> のまま表示する。
 */

import {
  QUAD_VERT,
  compileShader,
  createTexture,
  loadImageTexture,
  createOverlayCanvas,
  maxDpr,
  reduceMotion,
} from '../core/gl.js';

const SIM_BASE = 256; /* シミュレーション解像度(短辺) */
const JACOBI_ITERATIONS = 16;
const CURSOR_RADIUS = 60; /* スプラット半径 (CSS px) */
const SPLAT_FORCE = 0.025; /* 1スプラットで注入する歪み量 */
const DISTORTION_POWER = 1.0; /* 流れ場 → UV シフトの倍率 */
const VELOCITY_DISSIPATION = 0.97;
const FLOW_DISSIPATION = 0.98;

const FRAG_SPLAT = /* glsl */ `
precision highp float;

uniform sampler2D uSrc;
uniform float uRatio;     /* 領域のアスペクト比 */
uniform vec2 uPoint;      /* スプラット中心 (uv) */
uniform vec3 uValue;      /* 注入する値 */
uniform float uPointSize; /* ガウス半径^2 (uv) */
varying vec2 vUv;

void main() {
  vec2 p = vUv - uPoint;
  p.x *= uRatio;
  vec3 splat = 0.6 * pow(2.0, -dot(p, p) / uPointSize) * uValue;
  vec3 base = texture2D(uSrc, vUv).xyz;
  gl_FragColor = vec4(base + splat, 1.0);
}
`;

const FRAG_DIVERGENCE = /* glsl */ `
precision highp float;

uniform sampler2D uVel;
uniform vec2 uTexel;
varying vec2 vUv;

void main() {
  float L = texture2D(uVel, vUv - vec2(uTexel.x, 0.0)).x;
  float R = texture2D(uVel, vUv + vec2(uTexel.x, 0.0)).x;
  float T = texture2D(uVel, vUv + vec2(0.0, uTexel.y)).y;
  float B = texture2D(uVel, vUv - vec2(0.0, uTexel.y)).y;
  gl_FragColor = vec4(0.25 * (R - L + T - B), 0.0, 0.0, 1.0);
}
`;

const FRAG_PRESSURE = /* glsl */ `
precision highp float;

uniform sampler2D uPressure;
uniform sampler2D uDiv;
uniform vec2 uTexel;
varying vec2 vUv;

void main() {
  float L = texture2D(uPressure, vUv - vec2(uTexel.x, 0.0)).x;
  float R = texture2D(uPressure, vUv + vec2(uTexel.x, 0.0)).x;
  float T = texture2D(uPressure, vUv + vec2(0.0, uTexel.y)).x;
  float B = texture2D(uPressure, vUv - vec2(0.0, uTexel.y)).x;
  float divergence = texture2D(uDiv, vUv).x;
  gl_FragColor = vec4((L + R + B + T - divergence) * 0.25, 0.0, 0.0, 1.0);
}
`;

const FRAG_GRAD_SUB = /* glsl */ `
precision highp float;

uniform sampler2D uPressure;
uniform sampler2D uVel;
uniform vec2 uTexel;
varying vec2 vUv;

void main() {
  float L = texture2D(uPressure, vUv - vec2(uTexel.x, 0.0)).x;
  float R = texture2D(uPressure, vUv + vec2(uTexel.x, 0.0)).x;
  float T = texture2D(uPressure, vUv + vec2(0.0, uTexel.y)).x;
  float B = texture2D(uPressure, vUv - vec2(0.0, uTexel.y)).x;
  vec2 velocity = texture2D(uVel, vUv).xy - vec2(R - L, T - B);
  gl_FragColor = vec4(velocity, 0.0, 1.0);
}
`;

const FRAG_ADVECT = /* glsl */ `
precision highp float;

uniform sampler2D uVel;
uniform sampler2D uSrc;
uniform vec2 uTexel;
uniform float uDt;
uniform float uDissipation;
varying vec2 vUv;

void main() {
  vec2 coord = vUv - uDt * texture2D(uVel, vUv).xy * uTexel;
  gl_FragColor = uDissipation * texture2D(uSrc, coord);
}
`;

const FRAG_DISPLAY = /* glsl */ `
precision highp float;

uniform sampler2D uTex;  /* 画像 */
uniform sampler2D uFlow; /* 歪み量 (r) */
uniform sampler2D uVel;  /* 速度場 */
uniform vec2 uSize;      /* 描画領域サイズ (CSS px) */
uniform vec2 uImg;       /* 画像の natural サイズ */
uniform float uPower;
varying vec2 vUv;

void main() {
  float offset = texture2D(uFlow, vUv).r;
  vec2 vel = texture2D(uVel, vUv).xy + 0.001;
  vec2 uv = vUv - uPower * normalize(vel) * offset;

  /* cover フィット */
  vec2 ratio = vec2(
    min((uSize.x / uSize.y) / (uImg.x / uImg.y), 1.0),
    min((uSize.y / uSize.x) / (uImg.y / uImg.x), 1.0)
  );
  vec2 tuv = vec2(
    uv.x * ratio.x + (1.0 - ratio.x) * 0.5,
    uv.y * ratio.y + (1.0 - ratio.y) * 0.5
  );
  vec3 img = texture2D(uTex, clamp(tuv, 0.0, 1.0)).rgb;

  /* 輪郭も流れに合わせて曲がるよう、歪ませた後の uv でマスクする */
  vec2 aa = smoothstep(vec2(0.0), vec2(0.004), uv) *
            smoothstep(vec2(0.0), vec2(0.004), 1.0 - uv);
  float mask = aa.x * aa.y;

  gl_FragColor = vec4(img * mask, mask); /* premultiplied alpha */
}
`;

let stage = null;

function makeProgram(gl, fragSrc) {
  const program = gl.createProgram();
  gl.attachShader(program, compileShader(gl, gl.VERTEX_SHADER, QUAD_VERT));
  gl.attachShader(program, compileShader(gl, gl.FRAGMENT_SHADER, fragSrc));
  gl.bindAttribLocation(program, 0, 'aPosition');
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program));
  }
  const uniforms = {};
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < count; i++) {
    const info = gl.getActiveUniform(program, i);
    uniforms[info.name] = gl.getUniformLocation(program, info.name);
  }
  return { program, uniforms };
}

/*
 * 流体シム用の浮動小数テクスチャ形式を決める。
 * float + linear → half float + linear の順に試し、FBO が組めなければ null。
 */
function pickSimTextureType(gl) {
  const candidates = [];
  if (gl.getExtension('OES_texture_float') &&
      gl.getExtension('OES_texture_float_linear')) {
    candidates.push(gl.FLOAT);
  }
  const half = gl.getExtension('OES_texture_half_float');
  if (half && gl.getExtension('OES_texture_half_float_linear')) {
    candidates.push(half.HALF_FLOAT_OES);
  }
  for (const type of candidates) {
    const fbo = createFBO(gl, 4, 4, type);
    if (fbo) {
      gl.deleteFramebuffer(fbo.fbo);
      gl.deleteTexture(fbo.texture);
      return type;
    }
  }
  return null;
}

function createFBO(gl, w, h, type) {
  const texture = gl.createTexture();
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, type, null);

  const fbo = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(
    gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0,
  );
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fbo);
    gl.deleteTexture(texture);
    return null;
  }
  gl.viewport(0, 0, w, h);
  gl.clearColor(0, 0, 0, 1);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);

  return {
    texture,
    fbo,
    width: w,
    height: h,
    attach(unit) {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      return unit;
    },
  };
}

function createDoubleFBO(gl, w, h, type) {
  let a = createFBO(gl, w, h, type);
  let b = createFBO(gl, w, h, type);
  return {
    width: w,
    height: h,
    texelX: 1 / w,
    texelY: 1 / h,
    read: () => a,
    write: () => b,
    swap() {
      const t = a;
      a = b;
      b = t;
    },
  };
}

function getStage() {
  if (stage) return stage;

  const canvas = createOverlayCanvas('hover-distortion');
  const gl = canvas.getContext('webgl', { alpha: true, antialias: true });
  if (!gl) throw new Error('webgl unavailable');

  const simType = pickSimTextureType(gl);
  if (simType == null) throw new Error('float texture unavailable');

  const programs = {
    splat: makeProgram(gl, FRAG_SPLAT),
    divergence: makeProgram(gl, FRAG_DIVERGENCE),
    pressure: makeProgram(gl, FRAG_PRESSURE),
    gradSub: makeProgram(gl, FRAG_GRAD_SUB),
    advect: makeProgram(gl, FRAG_ADVECT),
    display: makeProgram(gl, FRAG_DISPLAY),
  };

  /* 全プログラムで attrib 0 = aPosition の同一クワッドを使い回す */
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
    gl.STATIC_DRAW,
  );
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  stage = { canvas, gl, simType, programs, items: [], raf: 0, dpr: 1 };

  const resize = () => {
    stage.dpr = maxDpr();
    canvas.width = window.innerWidth * stage.dpr;
    canvas.height = window.innerHeight * stage.dpr;
  };
  window.addEventListener('resize', resize);
  resize();

  document.addEventListener('pointermove', (e) => {
    for (const item of stage.items) {
      const rect = item.el.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      if (x < 0 || y < 0 || x > rect.width || y > rect.height) continue;
      const m = item.mouse;
      m.x = x;
      m.y = y;
      /* 初回はワープさせて巨大な速度が出ないようにする */
      if (m.px < -999) {
        m.px = x;
        m.py = y;
      }
      m.moved = true;
    }
  });

  return stage;
}

/* シムFBOへの1パス描画 */
function blit(gl, target) {
  gl.viewport(0, 0, target.width, target.height);
  gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}

function splat(s, item, u, v, vx, vy, vz, target) {
  const { gl, programs } = s;
  const p = programs.splat;
  gl.useProgram(p.program);
  gl.uniform1i(p.uniforms.uSrc, target.read().attach(1));
  gl.uniform1f(p.uniforms.uRatio, item.aspect);
  gl.uniform2f(p.uniforms.uPoint, u, v);
  gl.uniform3f(p.uniforms.uValue, vx, vy, vz);
  gl.uniform1f(p.uniforms.uPointSize, item.pointSize);
  blit(gl, target.write());
  target.swap();
}

function stepFluid(s, item) {
  const { gl, programs } = s;
  const { velocity, flow, divergence, pressure } = item;
  const dt = 1 / 60;

  const p1 = programs.divergence;
  gl.useProgram(p1.program);
  gl.uniform2f(p1.uniforms.uTexel, velocity.texelX, velocity.texelY);
  gl.uniform1i(p1.uniforms.uVel, velocity.read().attach(1));
  blit(gl, divergence);

  const p2 = programs.pressure;
  gl.useProgram(p2.program);
  gl.uniform2f(p2.uniforms.uTexel, velocity.texelX, velocity.texelY);
  gl.uniform1i(p2.uniforms.uDiv, divergence.attach(1));
  for (let i = 0; i < JACOBI_ITERATIONS; i++) {
    gl.uniform1i(p2.uniforms.uPressure, pressure.read().attach(2));
    blit(gl, pressure.write());
    pressure.swap();
  }

  const p3 = programs.gradSub;
  gl.useProgram(p3.program);
  gl.uniform2f(p3.uniforms.uTexel, velocity.texelX, velocity.texelY);
  gl.uniform1i(p3.uniforms.uPressure, pressure.read().attach(1));
  gl.uniform1i(p3.uniforms.uVel, velocity.read().attach(2));
  blit(gl, velocity.write());
  velocity.swap();

  const p4 = programs.advect;
  gl.useProgram(p4.program);
  gl.uniform2f(p4.uniforms.uTexel, velocity.texelX, velocity.texelY);

  gl.uniform1i(p4.uniforms.uVel, velocity.read().attach(1));
  gl.uniform1i(p4.uniforms.uSrc, velocity.read().attach(1));
  gl.uniform1f(p4.uniforms.uDt, dt);
  gl.uniform1f(p4.uniforms.uDissipation, VELOCITY_DISSIPATION);
  blit(gl, velocity.write());
  velocity.swap();

  /* 歪み量は速く流して長い尾を引かせる */
  gl.uniform1i(p4.uniforms.uVel, velocity.read().attach(1));
  gl.uniform1i(p4.uniforms.uSrc, flow.read().attach(2));
  gl.uniform1f(p4.uniforms.uDt, 8 * dt);
  gl.uniform1f(p4.uniforms.uDissipation, FLOW_DISSIPATION);
  blit(gl, flow.write());
  flow.swap();
}

function ensureLoop(s) {
  if (s.raf) return;
  const render = () => {
    s.raf = requestAnimationFrame(render);

    const { gl, programs, canvas } = s;
    const h = window.innerHeight;

    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    for (const item of s.items) {
      if (!item.loaded) continue;

      const rect = item.el.getBoundingClientRect();
      if (rect.bottom < -100 || rect.top > h + 100) continue;

      /* カーソルの移動を速度場と歪み量にスプラット */
      const m = item.mouse;
      if (m.moved) {
        m.moved = false;
        const dx = 6 * (m.x - m.px);
        const dy = 6 * (m.y - m.py);
        m.px = m.x;
        m.py = m.y;
        if (!reduceMotion && (dx !== 0 || dy !== 0)) {
          const u = m.x / rect.width;
          const v = 1 - m.y / rect.height;
          const r = CURSOR_RADIUS / rect.height;
          item.aspect = rect.width / rect.height;
          item.pointSize = r * r;
          splat(s, item, u, v, dx, -dy, 0, item.velocity);
          splat(s, item, u, v, SPLAT_FORCE, 0, 0, item.flow);
        }
      }

      stepFluid(s, item);

      /* 流れ場で歪ませた画像を要素の位置に描く */
      const p = programs.display;
      gl.useProgram(p.program);
      gl.enable(gl.BLEND);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(
        Math.round(rect.left * s.dpr),
        Math.round((h - rect.bottom) * s.dpr),
        Math.round(rect.width * s.dpr),
        Math.round(rect.height * s.dpr),
      );
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, item.texture);
      gl.uniform1i(p.uniforms.uTex, 0);
      gl.uniform1i(p.uniforms.uFlow, item.flow.read().attach(1));
      gl.uniform1i(p.uniforms.uVel, item.velocity.read().attach(2));
      gl.uniform2f(p.uniforms.uSize, rect.width, rect.height);
      gl.uniform2f(p.uniforms.uImg, item.imgSize[0], item.imgSize[1]);
      gl.uniform1f(p.uniforms.uPower, DISTORTION_POWER);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.disable(gl.BLEND);
    }
  };
  s.raf = requestAnimationFrame(render);
}

export function applyHoverDistortion(el) {
  if (el.tagName !== 'IMG') return;

  let s;
  try {
    s = getStage();
  } catch {
    return; /* WebGL や float テクスチャ非対応なら素の <img> のまま */
  }

  el.style.opacity = '0'; /* 表示は WebGL 側に任せ、レイアウトだけ残す */

  const rect = el.getBoundingClientRect();
  const aspect = rect.height > 0 ? rect.width / rect.height : 1.5;
  const simW = Math.round(SIM_BASE * Math.max(aspect, 1));
  const simH = Math.round(SIM_BASE / Math.min(aspect, 1));

  const item = {
    el,
    texture: createTexture(s.gl),
    imgSize: [1, 1],
    loaded: false,
    aspect,
    pointSize: 0.01,
    mouse: { x: -9999, y: -9999, px: -9999, py: -9999, moved: false },
    velocity: createDoubleFBO(s.gl, simW, simH, s.simType),
    flow: createDoubleFBO(s.gl, simW, simH, s.simType),
    divergence: createFBO(s.gl, simW, simH, s.simType),
    pressure: createDoubleFBO(s.gl, simW, simH, s.simType),
  };
  s.items.push(item);

  loadImageTexture(s.gl, item.texture, el.currentSrc || el.src)
    .then((size) => {
      item.imgSize = size;
      item.loaded = true;
    })
    .catch(() => {
      /* CORS 等で失敗したら素の <img> に戻す */
      el.style.opacity = '';
      s.items = s.items.filter((it) => it !== item);
      s.gl.deleteTexture(item.texture);
    });

  ensureLoop(s);
}
