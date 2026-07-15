# webgl — 擬似ライブラリ

HTML に属性を付けるだけで WebGL エフェクトを適用する。

```html
<script type="module" src="/libs/webgl/index.js"></script>

<div><img src="photo.jpg" data-ripple /></div>
```

## エフェクト一覧

| 属性                     | 対象             | 内容                                                       |
| ------------------------ | ---------------- | ---------------------------------------------------------- |
| `data-ripple`            | `<img>`          | スクロールで視界に入ると波紋が広がって像が現れる(一度きり) |
| `data-wave`              | `<img>`          | すりガラスの曇り越しに像が徐々に結ばれる(一度きり)         |
| `data-hover-distortion`  | `<img>`          | カーソルの速度・方向に応じて像がたわむ(常駐)               |
| `data-scroll-transition` | `<section>` など | ホイールで波がうねりながら次の画像へ全画面遷移             |

## 使い方

### data-ripple / data-wave / data-hover-distortion

```html
<img src="photo.jpg" data-ripple />
<img src="photo.jpg" data-wave />
<img src="photo.jpg" data-hover-distortion />
```

- `<img>` のレイアウト(サイズ・位置)はそのまま使われ、描画は固定オーバーレイの
  キャンバス(`canvas[data-webgl-overlay]`, `z-index: 5`)が担当する。
  重なり順を変えたい場合は CSS で `canvas[data-webgl-overlay] { z-index: …; }` を上書き。
- クロスオリジン画像はサーバーが CORS を許可している必要がある
  (`crossorigin="anonymous"` を img に付けておくとキャッシュの食い違いを防げる)。
  テクスチャ化に失敗した場合は素の `<img>` 表示にフォールバックする。
- `prefers-reduced-motion: reduce` ではアニメーションを省略する。

### data-scroll-transition

```html
<section data-scroll-transition data-image="a.jpg">…</section>
<section data-scroll-transition data-image="b.jpg">…</section>
```

- 各セクションは **高さ 100vh** を想定(波の通過とスクロール位置を同期させるため)。
- 画像は `data-image` 属性、または省略時はセクション内の `<img>` から取得する。
- ホイールイベントを乗っ取る全画面演出なので、1ページ占有で使う。
  他のスクロール系エフェクトとの同居は不向き。

## 構成

```
libs/webgl/
├─ index.js                  # 属性スキャナ(MutationObserver で動的要素にも対応)
├─ core/
│  └─ gl.js                  # 共通ヘルパー(シェーダコンパイル・テクスチャ・オーバーレイ)
└─ effects/
   ├─ ripple.js
   ├─ wave.js
   ├─ hover-distortion.js
   └─ scroll-transition.js
```

`effects/` 直下の `*.js` がライブラリ本体。同名フォルダは移植元のスタンドアロンデモで、
ライブラリからは参照していないため削除してよい。
