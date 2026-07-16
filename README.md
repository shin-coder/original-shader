# webgl — Simple Library

Apply WebGL effects just by adding attributes to HTML.

```html
<script type="module" src="/libs/webgl/index.js"></script>

<div><img src="photo.jpg" data-ripple /></div>
```

## Effect List

| Attribute                | Target            | Description                                                          |
| ------------------------ | ----------------- | --------------------------------------------------------------------- |
| `data-ripple`            | `<img>`           | A ripple spreads and the image appears when it enters the viewport on scroll (one-time) |
| `data-wave`              | `<img>`           | The image gradually comes into focus through frosted glass (one-time)  |
| `data-hover-distortion`  | `<img>`           | The image warps according to the cursor's speed and direction (persistent) |
| `data-scroll-transition` | `<section>`, etc. | A full-screen transition to the next image with a rippling wave, driven by the mouse wheel |

## Usage

### data-ripple / data-wave / data-hover-distortion

```html
<img src="photo.jpg" data-ripple />
<img src="photo.jpg" data-wave />
<img src="photo.jpg" data-hover-distortion />
```

- The `<img>`'s layout (size and position) is used as-is; rendering is handled by a fixed
  overlay canvas (`canvas[data-webgl-overlay]`, `z-index: 5`).
  To change the stacking order, override it in CSS with `canvas[data-webgl-overlay] { z-index: …; }`.
- Cross-origin images require the server to allow CORS
  (adding `crossorigin="anonymous"` to the img helps avoid cache mismatches).
  If texture creation fails, it falls back to displaying the plain `<img>`.
- Animation is skipped when `prefers-reduced-motion: reduce` is set.

### data-scroll-transition

```html
<section data-scroll-transition data-image="a.jpg">…</section>
<section data-scroll-transition data-image="b.jpg">…</section>
```

- Each section is expected to be **100vh tall** (to keep the wave's passage in sync with scroll position).
- The image is taken from the `data-image` attribute, or from an `<img>` inside the section if omitted.
- This is a full-screen effect that takes over wheel events, so it's meant to occupy an entire page.
  It doesn't play well alongside other scroll-based effects.

## Structure

```
libs/webgl/
├─ index.js                  # Attribute scanner (supports dynamic elements via MutationObserver)
├─ core/
│  └─ gl.js                  # Shared helpers (shader compilation, textures, overlay)
└─ effects/
   ├─ ripple.js
   ├─ wave.js
   ├─ hover-distortion.js
   └─ scroll-transition.js
```
