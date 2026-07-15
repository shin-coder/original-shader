'use strict';

/*
 * scroll-transition — ホイールで波がうねりながら次の像へ遷移
 * 使い方:
 *   <section data-scroll-transition data-image="a.jpg">…</section>
 *   <section data-scroll-transition data-image="b.jpg">…</section>
 * 各セクションは高さ 100vh を想定(スクロール位置と波の通過を同期させるため)。
 * data-image の代わりにセクション内の <img> を画像ソースにもできる。
 * 背景として body 直下に固定キャンバスを敷くため、ページ全体を占有する
 * 演出向け。他のスクロール系エフェクトとの同居は不向き。
 */

import {
  QUAD_VERT,
  createProgram,
  createQuad,
  createTexture,
  loadImageTexture,
  maxDpr,
  reduceMotion,
} from '../core/gl.js';

const FRAG = /* glsl */ `
precision highp float;

uniform sampler2D uTex0; /* 遷移元 */
uniform sampler2D uTex1; /* 遷移先 */
uniform vec2 uRes;
uniform vec2 uImg0;
uniform vec2 uImg1;
uniform float uProgress; /* 0..1 */
uniform float uDir;      /* 遷移方向: 次へ=1 / 前へ=-1 */
varying vec2 vUv;

/* cover フィット */
vec2 cover(vec2 uv, vec2 img) {
  vec2 ratio = vec2(
    min((uRes.x / uRes.y) / (img.x / img.y), 1.0),
    min((uRes.y / uRes.x) / (img.y / img.x), 1.0)
  );
  return vec2(
    uv.x * ratio.x + (1.0 - ratio.x) * 0.5,
    uv.y * ratio.y + (1.0 - ratio.y) * 0.5
  );
}

/* 色分散つきサンプリング */
vec3 refractSample(sampler2D tex, vec2 uv, vec2 refr, float str) {
  float disp = 0.05 * str;
  vec3 c;
  c.r = texture2D(tex, uv + refr * (1.0 + disp)).r;
  c.g = texture2D(tex, uv + refr).g;
  c.b = texture2D(tex, uv + refr * (1.0 - disp)).b;
  return c;
}

void main() {
  float p = uProgress;
  float str = sin(3.14159265 * p); /* 遷移の中間で効果最大、両端でゼロ */

  /* スクロール方向に統一した縦座標。
     下へ進む時(uDir=1)は波が下から上へ、上へ戻る時は上から下へ通過する */
  float yy = uDir > 0.0 ? vUv.y : 1.0 - vUv.y;

  float AMP = 0.10;   /* 波のうねりの高さ (UV比) */
  float BAND = 0.08;  /* 境界の柔らかさ (UV比) */

  /* 横幅に対して約2/3周期の大きな正弦波1本。
     位相が進行とともにずれ、境界線そのものがうねりながら通過する */
  float phase = vUv.x * 3.93 + p * 1.6;
  float und = sin(phase);

  /* 波が画面外から入り画面外へ抜けるよう余白をとって前進させる */
  float margin = AMP + BAND + 0.02;
  float front = mix(-margin, 1.0 + margin, p);
  float waveY = front + und * AMP;

  /* 波面からの距離。近傍だけを局所的にたわませる */
  float dist = yy - waveY;
  float g = exp(-(dist * dist) / (BAND * BAND * 4.0));
  vec2 refr;
  refr.x = cos(phase) * 0.4; /* 波の傾きに沿った横ずれ */
  refr.y = -uDir;            /* 進行方向へ引きずる */
  refr *= g * str * 0.05;

  /* 画面全体もスクロール方向へごくわずかに流す */
  vec2 pull = vec2(0.0, -uDir * str * 0.025);

  vec3 c0 = refractSample(uTex0, cover(vUv, uImg0) + pull, refr, g * str);
  vec3 c1 = refractSample(uTex1, cover(vUv, uImg1) + pull, refr, g * str);

  /* 波の境界線を挟んで切り替え */
  float m = smoothstep(BAND, -BAND, dist);
  gl_FragColor = vec4(mix(c0, c1, m), 1.0);
}
`;

const DURATION = 1100;
const easeInOutCubic = (t) =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

let sys = null;

function getSystem() {
  if (sys) return sys;

  /* 背景キャンバス(コンテンツの背面に敷く) */
  const canvas = document.createElement('canvas');
  canvas.dataset.webglOverlay = 'scroll-transition';
  Object.assign(canvas.style, {
    position: 'fixed',
    inset: '0',
    width: '100%',
    height: '100%',
    pointerEvents: 'none',
    zIndex: '-1',
  });
  document.body.appendChild(canvas);

  const gl = canvas.getContext('webgl', { antialias: true });
  const program = createProgram(gl, QUAD_VERT, FRAG);
  gl.useProgram(program);
  createQuad(gl, program);

  const loc = {
    uTex0: gl.getUniformLocation(program, 'uTex0'),
    uTex1: gl.getUniformLocation(program, 'uTex1'),
    uRes: gl.getUniformLocation(program, 'uRes'),
    uImg0: gl.getUniformLocation(program, 'uImg0'),
    uImg1: gl.getUniformLocation(program, 'uImg1'),
    uProgress: gl.getUniformLocation(program, 'uProgress'),
    uDir: gl.getUniformLocation(program, 'uDir'),
  };
  gl.uniform1i(loc.uTex0, 0);
  gl.uniform1i(loc.uTex1, 1);

  sys = {
    canvas,
    gl,
    loc,
    slides: [],
    state: {
      current: 0,
      from: 0,
      to: 0,
      animating: false,
      start: 0,
      dir: 1,
      scrollFrom: 0,
      scrollDest: 0,
    },
  };

  function startTransition(next) {
    const { state } = sys;
    state.from = state.current;
    state.to = next;
    state.dir = next > state.current ? 1 : -1;
    if (reduceMotion) {
      state.current = next; /* アニメーション省略で即切り替え */
      window.scrollTo(0, next * window.innerHeight);
      return;
    }
    state.animating = true;
    state.start = performance.now();
    state.scrollFrom = window.scrollY;
    state.scrollDest = next * window.innerHeight;
  }

  /* ホイールでセクション移動(スクロール連動ではなく離散遷移) */
  window.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const { state, slides } = sys;
      if (state.animating) return;
      if (Math.abs(e.deltaY) < 8) return;
      const dir = e.deltaY > 0 ? 1 : -1;
      const next = Math.min(Math.max(state.current + dir, 0), slides.length - 1);
      if (next === state.current) return;
      startTransition(next);
    },
    { passive: false },
  );

  function resize() {
    const dpr = maxDpr();
    canvas.width = window.innerWidth * dpr;
    canvas.height = window.innerHeight * dpr;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(loc.uRes, window.innerWidth, window.innerHeight);
  }
  window.addEventListener('resize', resize);
  resize();

  function render(now) {
    requestAnimationFrame(render);
    const { state, slides } = sys;
    if (!slides.length) return;

    let progress = 0;
    let from = state.current;
    let to = state.current;

    if (state.animating) {
      const t = Math.min((now - state.start) / DURATION, 1);
      progress = easeInOutCubic(t);
      from = state.from;
      to = state.to;
      /* 同じ進行度でスクロール位置も駆動 → 波の通過とスクロールが常に一致 */
      window.scrollTo(
        0,
        state.scrollFrom + (state.scrollDest - state.scrollFrom) * progress,
      );
      if (t >= 1) {
        state.current = state.to;
        state.animating = false;
      }
    }

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, slides[from].texture);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, slides[to].texture);

    gl.uniform2f(loc.uImg0, slides[from].size[0], slides[from].size[1]);
    gl.uniform2f(loc.uImg1, slides[to].size[0], slides[to].size[1]);
    gl.uniform1f(loc.uProgress, progress);
    gl.uniform1f(loc.uDir, state.dir);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  requestAnimationFrame(render);

  return sys;
}

export function applyScrollTransition(el) {
  const s = getSystem();

  /* 画像ソース: data-image 属性、なければセクション内の <img> */
  let src = el.dataset.image;
  if (!src) {
    const img = el.querySelector('img');
    if (img) {
      src = img.currentSrc || img.src;
      img.style.display = 'none'; /* 表示は背景キャンバス側に任せる */
    }
  }
  if (!src) return;

  const slide = { el, texture: createTexture(s.gl), size: [1, 1] };
  s.slides.push(slide);

  loadImageTexture(s.gl, slide.texture, src).then((size) => {
    slide.size = size;
  }).catch(() => {});
}
