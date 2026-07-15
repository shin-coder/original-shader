import { applyRipple } from './effects/ripple.js';
import { applyWave } from './effects/wave.js';
import { applyHoverDistortion } from './effects/hover-distortion.js';
import { applyScrollTransition } from './effects/scroll-transition.js';

/*
 * 属性名 → エフェクト本体の対応表。
 *   <img src="photo.jpg" data-ripple>            … 波紋リビール
 *   <img src="photo.jpg" data-wave>              … 曇った硝子のリビール
 *   <img src="photo.jpg" data-hover-distortion>  … カーソル追従の歪み
 *   <section data-scroll-transition data-image="photo.jpg"> … 全画面遷移(100vh想定)
 */
const EFFECTS = {
  'data-ripple': applyRipple,
  'data-wave': applyWave,
  'data-hover-distortion': applyHoverDistortion,
  'data-scroll-transition': applyScrollTransition,
};

function scan(root = document) {
  for (const [attr, apply] of Object.entries(EFFECTS)) {
    root.querySelectorAll(`[${attr}]:not([${attr}-init])`).forEach((el) => {
      el.setAttribute(`${attr}-init`, '');
      apply(el); // WebGL処理本体
    });
  }
}

// 後から追加された要素にも対応
new MutationObserver(() => scan()).observe(document.documentElement, {
  childList: true,
  subtree: true,
});

if (document.body) {
  scan();
} else {
  document.addEventListener('DOMContentLoaded', () => scan());
}
