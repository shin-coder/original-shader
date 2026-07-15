'use strict';

/*
 * ripple — 波紋リビール
 * 使い方: <img src="photo.jpg" data-ripple>
 * スクロールで視界に入ると、中心から波紋がひとまわり広がって像が現れる。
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
uniform vec2 uImg;    /* 画像の natural サイズ */
uniform vec2 uPlane;  /* 表示枠のサイズ (CSS px) */
uniform float uProgress; /* 0..1 */
varying vec2 vUv;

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

  float p = uProgress;
  float str = sin(3.14159265 * p); /* 中間で最大、両端でゼロ */

  /* 中心原点・真円になるようアスペクト補正した極座標 */
  float aspect = uPlane.x / uPlane.y;
  vec2 c = (vUv - 0.5) * vec2(aspect, 1.0);
  float r = length(c);
  vec2 dir = c / max(r, 0.0001);

  float W = 0.22;                               /* 波紋の帯幅 */
  float maxR = length(vec2(aspect, 1.0)) * 0.5; /* 中心から角までの距離 */
  float ringR = p * (maxR + W);                 /* 波紋の現在半径 */
  float d = r - ringR;

  /* 帯の中だけで1周期うねる波形(外へ押して内へ引く、一度きり) */
  float band = exp(-(d * d) / (W * W));
  float wave = sin(clamp(d / W, -1.0, 1.0) * 3.14159265) * band;

  vec2 offs = dir * wave * str * 0.055;

  /* 波紋に沿った放射方向の色分散 */
  float ca = str * band * 0.012;
  vec3 col;
  col.r = texture2D(uTex, uv + offs + dir * ca).r;
  col.g = texture2D(uTex, uv + offs).g;
  col.b = texture2D(uTex, uv + offs - dir * ca).b;

  /* 波紋の山にのる淡いハイライト */
  col += band * str * 0.12;

  float alpha = smoothstep(0.0, 0.45, p);
  gl_FragColor = vec4(col * alpha, alpha); /* premultiplied alpha */
}
`;

const DURATION = 1500;
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);

let stage = null;

function getStage() {
  if (stage) return stage;

  const canvas = createOverlayCanvas('ripple');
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
  };
  gl.uniform1i(loc.uTex, 0);

  /* 近接した要素同士の描画が重なっても消し合わないように */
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

      /* 波紋が抜けきったら元の <img> に表示を戻し、WebGL 側は退場 */
      if (progress >= 1) {
        finish(s, item);
        continue;
      }
      if (progress <= 0) continue;

      const rect = item.el.getBoundingClientRect();
      if (rect.bottom < -100 || rect.top > h + 100) continue; /* 画面外 */

      /* DOM の枠位置をそのままビューポートに割り当てて描画 */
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

export function applyRipple(el) {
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
    .catch(() => finish(s, item)); /* CORS 等で失敗したら素の <img> に戻す */

  whenImageReady(el).then(() => {
    if (s.items.includes(item)) s.observer.observe(el);
  });

  ensureLoop(s);
}
