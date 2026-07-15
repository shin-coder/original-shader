'use strict';

/* ================= 共通 WebGL ヘルパー ================= */

/* フルスクリーン矩形用の共通頂点シェーダ */
export const QUAD_VERT = /* glsl */ `
attribute vec2 aPosition;
varying vec2 vUv;
void main() {
  vUv = aPosition * 0.5 + 0.5;
  gl_Position = vec4(aPosition, 0.0, 1.0);
}
`;

export const reduceMotion =
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    throw new Error(gl.getShaderInfoLog(shader));
  }
  return shader;
}

export function createProgram(gl, vertSrc, fragSrc) {
  const program = gl.createProgram();
  gl.attachShader(program, compileShader(gl, gl.VERTEX_SHADER, vertSrc));
  gl.attachShader(program, compileShader(gl, gl.FRAGMENT_SHADER, fragSrc));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program));
  }
  return program;
}

/* フルスクリーン矩形(TRIANGLE_STRIP)をセットアップ */
export function createQuad(gl, program) {
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(
    gl.ARRAY_BUFFER,
    new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
    gl.STATIC_DRAW,
  );
  const aPosition = gl.getAttribLocation(program, 'aPosition');
  gl.enableVertexAttribArray(aPosition);
  gl.vertexAttribPointer(aPosition, 2, gl.FLOAT, false, 0, 0);
}

/* 読み込み完了までの1pxプレースホルダ付きテクスチャ */
export function createTexture(gl) {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texImage2D(
    gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE,
    new Uint8Array([16, 16, 20, 0]),
  );
  return texture;
}

/*
 * src の画像を CORS 付きで読み込み、テクスチャへアップロードする。
 * 解決値は [naturalWidth, naturalHeight]。失敗時は reject。
 */
export function loadImageTexture(gl, texture, src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
        resolve([img.naturalWidth, img.naturalHeight]);
      } catch (err) {
        reject(err);
      }
    };
    img.onerror = () => reject(new Error(`image load failed: ${src}`));
    img.src = src;
  });
}

/* 対象の <img> 自身のレイアウト確定(load)を待つ */
export function whenImageReady(imgEl) {
  if (imgEl.tagName !== 'IMG' || (imgEl.complete && imgEl.naturalWidth > 0)) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    imgEl.addEventListener('load', resolve, { once: true });
    imgEl.addEventListener('error', resolve, { once: true });
  });
}

/*
 * 固定フルスクリーンのオーバーレイキャンバスを生成。
 * z-index は CSS の canvas[data-webgl-overlay] で上書き可能。
 */
export function createOverlayCanvas(name) {
  const canvas = document.createElement('canvas');
  canvas.dataset.webglOverlay = name;
  Object.assign(canvas.style, {
    position: 'fixed',
    inset: '0',
    width: '100%',
    height: '100%',
    pointerEvents: 'none',
    zIndex: '5',
  });
  document.body.appendChild(canvas);
  return canvas;
}

export function maxDpr() {
  return Math.min(window.devicePixelRatio || 1, 2);
}
