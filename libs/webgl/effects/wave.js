'use strict';

/*
 * wave — 曇った硝子のリビール
 * 使い方: <img src="photo.jpg" data-wave>
 * スクロールで視界に入ると、すりガラスの曇り越しに像がすこしずつ結ばれる。
 * 完了後は元の <img> の表示に戻し、WebGL 側は退場する。
 */

import {
  QUAD_VERT,
  createProgram,
  createQuad,
  createTexture,
  loadImageTexture,
  whenImageReady,
  createOverlayCanvas,
  maxDpr,
  reduceMotion,
} from '../core/gl.js';

const FRAG = /* glsl */ `
precision highp float;

uniform sampler2D uTex;
uniform float uProgress;
uniform float uTime;
uniform vec2 uImg;    /* 画像の natural サイズ */
uniform vec2 uPlane;  /* 表示枠のサイズ (CSS px) */
varying vec2 vUv;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float surface(vec2 p) {
  float h = 0.0;
  h += noise(p * 3.0) * 0.6;
  h += noise(p * 7.0 + 13.7) * 0.3;
  h += abs(noise(p * 1.6 - 4.2) - 0.5) * 0.8;
  return h;
}

void main() {
  /* cover フィット */
  vec2 ratio = vec2(
    min((uPlane.x / uPlane.y) / (uImg.x / uImg.y), 1.0),
    min((uPlane.y / uPlane.x) / (uImg.y / uImg.x), 1.0)
  );
  vec2 uv = vec2(
    vUv.x * ratio.x + (1.0 - ratio.x) * 0.5,
    vUv.y * ratio.y + (1.0 - ratio.y) * 0.5
  );

  float str = 1.0 - uProgress;

  float aspect = uPlane.x / max(uPlane.y, 1.0);
  vec2 p = vUv * vec2(aspect, 1.0) * 2.4 + uTime * 0.08 * str;
  float e = 0.035;
  float h = surface(p);
  vec2 nrm = vec2(
    surface(p + vec2(e, 0.0)) - h,
    surface(p + vec2(0.0, e)) - h
  ) / e;

  /* 曇りのみ: 近傍のずれたサンプルを混ぜてすりガラス化 */
  float frost = str * str;
  vec2 jitter = nrm * 0.038 * frost;
  float radius = 0.045 * frost;

  vec3 col = texture2D(uTex, uv + jitter).rgb;
  col += texture2D(uTex, uv + jitter + vec2(radius, 0.0)).rgb;
  col += texture2D(uTex, uv + jitter + vec2(-radius, 0.0)).rgb;
  col += texture2D(uTex, uv + jitter + vec2(0.0, radius)).rgb;
  col += texture2D(uTex, uv + jitter + vec2(0.0, -radius)).rgb;
  col += texture2D(uTex, uv + jitter + nrm * 0.024 * frost).rgb;
  col += texture2D(uTex, uv + jitter - nrm * 0.024 * frost).rgb;
  col /= 7.0;

  float alpha = smoothstep(0.0, 0.7, uProgress);
  gl_FragColor = vec4(col * alpha, alpha); /* premultiplied alpha */
}
`;

const DURATION = 1600;
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);

let stage = null;

function getStage() {
  if (stage) return stage;

  const canvas = createOverlayCanvas('wave');
  const gl = canvas.getContext('webgl', {
    alpha: true,
    premultipliedAlpha: true,
    antialias: true,
  });
  const program = createProgram(gl, QUAD_VERT, FRAG);
  gl.useProgram(program);
  createQuad(gl, program);

  const loc = {
    uTex: gl.getUniformLocation(program, 'uTex'),
    uImg: gl.getUniformLocation(program, 'uImg'),
    uPlane: gl.getUniformLocation(program, 'uPlane'),
    uProgress: gl.getUniformLocation(program, 'uProgress'),
    uTime: gl.getUniformLocation(program, 'uTime'),
  };
  gl.uniform1i(loc.uTex, 0);

  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  stage = { canvas, gl, loc, items: [], raf: 0, dpr: 1 };

  const resize = () => {
    stage.dpr = maxDpr();
    canvas.width = window.innerWidth * stage.dpr;
    canvas.height = window.innerHeight * stage.dpr;
  };
  window.addEventListener('resize', resize);
  resize();

  stage.observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      const item = stage.items.find((it) => it.el === entry.target);
      if (item && !item.triggered) {
        item.triggered = true;
        stage.observer.unobserve(entry.target);
      }
    });
  }, { threshold: 0.25 });

  return stage;
}

function ensureLoop(s) {
  if (s.raf) return;
  const render = (now) => {
    const { gl, loc, canvas } = s;
    const h = window.innerHeight;

    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    for (const item of [...s.items]) {
      let progress = 0;
      if (item.triggered && item.loaded) {
        if (!item.animStart) item.animStart = now;
        progress = reduceMotion
          ? 1
          : easeOutCubic(Math.min((now - item.animStart) / DURATION, 1));
      }

      /* 曇りが晴れきったら元の <img> に表示を戻し、WebGL 側は退場 */
      if (progress >= 1) {
        finish(s, item);
        continue;
      }
      if (progress <= 0) continue;

      const rect = item.el.getBoundingClientRect();
      if (rect.bottom < -100 || rect.top > h + 100) continue; /* 画面外 */

      gl.viewport(
        Math.round(rect.left * s.dpr),
        Math.round((h - rect.bottom) * s.dpr),
        Math.round(rect.width * s.dpr),
        Math.round(rect.height * s.dpr),
      );

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, item.texture);
      gl.uniform2f(loc.uImg, item.imgSize[0], item.imgSize[1]);
      gl.uniform2f(loc.uPlane, rect.width, rect.height);
      gl.uniform1f(loc.uProgress, progress);
      gl.uniform1f(loc.uTime, now * 0.001);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    if (s.items.length) {
      s.raf = requestAnimationFrame(render);
    } else {
      s.raf = 0;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
  };
  s.raf = requestAnimationFrame(render);
}

function finish(s, item) {
  item.el.style.opacity = '';
  s.items = s.items.filter((it) => it !== item);
  s.observer.unobserve(item.el);
  s.gl.deleteTexture(item.texture);
}

export function applyWave(el) {
  if (el.tagName !== 'IMG') return;

  const s = getStage();
  el.style.opacity = '0'; /* リビール完了までは DOM 側を隠す */

  const item = {
    el,
    texture: createTexture(s.gl),
    imgSize: [1, 1],
    triggered: false,
    loaded: false,
    animStart: 0,
  };
  s.items.push(item);

  loadImageTexture(s.gl, item.texture, el.currentSrc || el.src)
    .then((size) => {
      item.imgSize = size;
      item.loaded = true;
    })
    .catch(() => finish(s, item));

  whenImageReady(el).then(() => {
    if (s.items.includes(item)) s.observer.observe(el);
  });

  ensureLoop(s);
}
