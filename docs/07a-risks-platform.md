# 07a — Platform Risk Analysis (P001 – P025)

> Companion to `PLAN-v2.md`. This document catalogues **platform-level risks** that will surface during the iPad-first redesign: Safari/WebKit quirks, iOS sandbox limits, WebGL gaps, file/share APIs, and PWA shape. It does **not** propose code changes — only mitigations to bake into the design phase.

---

## 1. Scope & method

This survey targets the runtime environment we are actually shipping to: **iPadOS 16 / 17 / 18 Safari, the same WebKit engine inside any WKWebView wrapper, and the iPadOS PWA "standalone" mode** (Home Screen install). All other engines (Blink/Gecko) are effectively non-existent on iPad — iOS browsers must use WebKit per App Store policy except inside the EU under DMA, which is out of scope.

Source categories used: **MDN** (Web API support tables), **WebKit blog & bugs.webkit.org** (authoritative behaviour and regressions), **Apple Developer Forums / documentation** (Pencil hover, safe-area, Storage), **TechCrunch / MacRumors** (ProMotion / Pencil ship-date confirmation), **engine vendor write-ups** (Wonderland Engine on Safari Metal/WebGL, Babylon/Three forums on context-lost), **Stack Overflow / GitHub issues** (real-world bug patterns), and **web.dev** for COOP/COEP and PWA installability.

**Out of scope** (other agents will cover): engine/algorithm correctness (P026–P050: skinning math, IK, mesh subdivision, perf budgets) — UX/touch interaction design (P051–P075: gesture vocabulary, hit-target sizing, modal scrim/dismiss conventions) — data, persistence schema, and export pipelines beyond the platform-level transport facts noted here (P076–P100). Where this document touches on quota, blob limits, or codec names, those are platform facts the data-agent will build on, not data-policy proposals.

---

## 2. Severity legend

- **Blocker** — Phase 1 cannot ship until this is mitigated. Either the app silently fails for the typical iPad user or a core flow is impossible.
- **High** — Affects **50%+** of iPad users in a Phase-1 build (any iPad on iPadOS 16+, any user who backgrounds the tab, any user who loads a non-trivial atlas).
- **Medium** — Affects **10–50%** of users (specific iPad SKUs, specific iPadOS minor versions, Pencil 2 owners, users who try to share to a particular app).
- **Low** — Edge case but real (private-browsing mode, EU-DMA browsers, WKWebView wrapper path, Stage Manager free-form windowing).

Severity is conservative: when in doubt the risk is rated **down** and the mitigation cost is what drives prioritisation.

---

## 3. Problems P001 – P025

### P001 — WebGL context lost when Safari is backgrounded

**Severity:** Blocker
**Phase affected:** 1
**Symptom:** User loads MMP on iPad, rigs a character, switches to Mail to grab a reference image, switches back — canvas is black or shows "WebGL: context lost." Rest of the app still renders DOM but the editor is dead until reload. ProjectState in memory is fine; the GL contents (programs, VBOs, textures) are not.
**Root cause:** WebKit aggressively reclaims the Metal-backed GL context when the tab is sent to the background, and iPadOS 17 / 16.7 introduced a regression that fires the loss far more often than before. Pre-iOS-17 the rate was already ~20x iOS 17 according to the linked WebKit bug, and the issue was only partially mitigated by Safari 17.1.
**Citations:**
- https://bugs.webkit.org/show_bug.cgi?id=261331 — "REGRESSION (iPadOS 17 Developer Beta 8): WebGL: context lost when backgrounding Safari"
- https://bugs.webkit.org/show_bug.cgi?id=262628 — follow-up tracking on iOS 17 stable
- https://discourse.threejs.org/t/context-lost-when-backgrounding-safari-on-ios-17-developer-beta-8/55772 — Three.js community confirmation
**Mitigation:** Add `webglcontextlost` / `webglcontextrestored` listeners on the canvas before any first frame. On `lost`, `preventDefault()` so the browser will fire `restored`. On `restored`, fully rebuild: reupload atlas texture, recompile both shader programs, re-create all VBOs from `ProjectState.meshBuffers` source data, re-bind palette. Treat the GL layer as derived state — `ProjectState` is the only source of truth, never store *only* in VBO. Wire this up *before* the Phase-1 pointer rewrite or no iPad QA will be valid.
**Affected files / areas:** `src/gl/context.js` (no current listener), `src/gl/Renderer.js`, `src/gl/MeshBuffer.js`, `src/gl/BackgroundBuffer.js`, `src/gl/BoneGizmoBuffer.js`, `src/gl/TextureManager.js`, `src/gl/ShaderProgram.js`, `src/main.js` (need a `rebuildGL()` orchestrator).

### P002 — `localStorage` 5 MB quota will explode for any atlas > ~3 MB

**Severity:** Blocker
**Phase affected:** 1
**Symptom:** User imports a 4096×4096 PNG of their OC and starts editing. Either auto-save silently fails (current code path: it warns once and disables itself) and the user loses everything on tab close, or — worse — `JSON.stringify(project)` plus the WebP-encoded data-URL pushes past 5 MB and `setItem` throws `QuotaExceededError` mid-edit.
**Root cause:** WebKit enforces a hard 5 MiB per-origin localStorage quota; once hit, every `setItem` throws synchronously. The current `Persistence.js` stores the *entire* atlas as a data-URL inside localStorage, so the ceiling is reached at a smaller image than users expect.
**Citations:**
- https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria — 5 MiB per-origin baseline for Web Storage
- https://trackjs.com/javascript-errors/failed-to-execute-setitem-on-storage/ — QuotaExceededError patterns including iOS/macOS private mode
- https://webkit.org/blog/14403/updates-to-storage-policy/ — WebKit Storage API and quotas reference
**Mitigation:** Move atlas + project blobs to **IndexedDB** (or OPFS, see P008) and keep only a tiny `lastOpenedProjectId` in `localStorage`. Stop encoding the atlas as a data-URL — store as `Blob` directly in IDB. Surface a non-dismissible toast when `StorageManager.estimate()` < 5 MB free so the user can free space *before* hitting the wall. Reaffirms the Phase-1 line "localStorage quota notification" in `PLAN-v2.md`.
**Affected files / areas:** `src/data/Persistence.js` (entire file; remove `PROJECT_KEY` / `ATLAS_KEY` use of `localStorage`), `src/main.js` (`installAutoSave`, `tryRestore`), new IDB wrapper module.

### P003 — iOS Safari kills the tab when WebGL resident memory crosses ~256–384 MB

**Severity:** Blocker
**Phase affected:** 1
**Symptom:** Power user rigs a multi-region character at 4K with onion-skinning enabled. Tab reloads itself with no warning, dropping unsaved work. On older iPads (iPad 8, iPad mini 5) this happens at a much smaller atlas.
**Root cause:** WebKit applies a per-tab memory ceiling and forces "page reload due to memory issue" rather than letting the OS OOM-kill. The Unity, Flutter and Emscripten communities have all converged on ~256 MB historic / ~384 MB modern as the practical canvas+heap budget; resizing an on-canvas WebGL buffer leaks memory cumulatively and trips the limit faster than expected.
**Citations:**
- https://discussions.unity.com/t/webgl-memory-increment-issue-and-crash-on-ios/894771 — community-confirmed 256→500 MB crash range
- https://bugs.webkit.org/show_bug.cgi?id=219780 — "Resizing on-screen WebGL canvas in iOS Safari causes memory leak"
- https://developer.apple.com/forums/thread/741624 — Apple-acknowledged tab memory limit
**Mitigation:** (a) Cap atlas decode at `min(MAX_TEXTURE_SIZE, 4096)` and downsample before upload; warn the user when they import larger. (b) Resize the canvas via CSS transform, not by mutating `canvas.width`/`height` on every `ResizeObserver` tick (the current `fitToContainer` in `src/gl/context.js` is a known leak vector). (c) Reuse a single FBO/renderbuffer per use, never reallocate per frame. (d) Track a soft budget in `debug.js` so we get a console signal *before* the silent reload. Reads as 3 mitigations and a diagnostic.
**Affected files / areas:** `src/gl/context.js` (`fitToContainer`), `src/gl/TextureManager.js` (atlas upload path), `src/main.js` (atlas import), `src/utils/debug.js` (budget telemetry).

### P004 — `createImageBitmap` leaks until tab-reload on Safari 15+; `.close()` is a no-op

**Severity:** High
**Phase affected:** 1
**Symptom:** Each time the user imports a new atlas (or, in Phase 2, picks a different template from the gallery), tab memory grows monotonically. Eventually triggers P003 even though the user thought they were "starting fresh."
**Root cause:** WebKit's `createImageBitmap` implementation didn't report its memory cost to GC, so the bitmap pinned its decoded bytes regardless of explicit `.close()`. The fix landed in WebKit only in late 2024 (via bug 187964) — older iPadOS minor versions still in the field will exhibit it.
**Citations:**
- https://bugs.webkit.org/show_bug.cgi?id=229825 — "Memory Leak when using createImageBitmap() in Safari 15 (iOS)" (originally opened Sept 2021, resolved Nov 2024)
- https://dev.to/nektro/createimagebitmap-polyfill-for-safari-and-edge-228 — community polyfill pattern
**Mitigation:** Always call `bitmap.close()` after `uploadAtlas()` (harmless on platforms where it's a no-op; the spec requires it). When switching atlases, null out `ProjectState.atlasBitmap` and force a GC opportunity by `await new Promise(r=>setTimeout(r,0))` before the next decode. For Phase 2's template gallery, use `<img>` + `texImage2D(image)` for thumbnails rather than per-thumb `createImageBitmap`.
**Affected files / areas:** `src/main.js` (`loadAtlasFile`), `src/data/Persistence.js` (`dataURLToBitmap`), `src/gl/TextureManager.js` (`uploadAtlas`), future `TemplateGallery.js`.

### P005 — `user-scalable=no` is silently ignored; we need `touch-action: none` instead

**Severity:** Blocker
**Phase affected:** 1
**Symptom:** Two-finger pinch-zoom on the canvas zooms the *browser viewport* (rendering chrome and UI gigantic) instead of the project view. Subsequent two-finger drags double-pan: once because the viewport is zoomed, once because our pinch handler also moved.
**Root cause:** WebKit deliberately ignores `maximum-scale=1`, `minimum-scale=1`, and `user-scalable=no` in the viewport meta tag since iOS 10 for accessibility reasons; the only working alternative is the CSS `touch-action` property scoped to the canvas. Setting `touch-action: none` on the GL canvas plus the compose canvas blocks all default gestures (zoom, double-tap-zoom, scroll, pan) and routes them to JS.
**Citations:**
- https://lukeplant.me.uk/blog/posts/you-can-stop-using-user-scalable-no-and-maximum-scale-1-in-viewport-meta-tags-now/ — historical context and iOS 10 change
- https://bugzilla.mozilla.org/show_bug.cgi?id=1340064 — Firefox tracking issue with iOS 10 changelog citation
- https://developer.apple.com/forums/thread/52553 — Apple confirms behaviour
**Mitigation:** Set `touch-action: none` on `#gl-canvas`, `#overlay-canvas`, `#compose-canvas`, `#compose-overlay`. Leave the `<meta viewport>` alone except to add `viewport-fit=cover` (see P006). Add `touch-action: manipulation` to top-level buttons and `pan-y` to scrollable side rails so the user *can* still zoom OS-level on UI chrome (a11y win) but never on the working canvas.
**Affected files / areas:** `index.html` (CSS block at top; viewport meta), `src/ui/ComposeViewport.js` and `src/input/MouseHandler.js` (no JS change but the listeners need `{ passive: false }` once `touch-action` routes the events).

### P006 — Notch / home-indicator overlap without `viewport-fit=cover` + `env(safe-area-inset-*)`

**Severity:** High
**Phase affected:** 1
**Symptom:** On iPad Pro / iPad Air with rounded corners, our 44 px-tall toolbar (`#toolbar`) gets clipped under the home indicator in landscape; in portrait, the status-bar pill overlaps the leftmost tab. In iPadOS standalone (Home Screen install) the problem is worse — there's no Safari chrome to absorb the inset.
**Root cause:** Without `viewport-fit=cover`, the browser pads our viewport to the "safe area" automatically *but* refuses to extend into the rounded corners; with `cover`, we get the full screen and become responsible for honouring `env(safe-area-inset-top|right|bottom|left)`. The current `index.html` uses `viewport` without `viewport-fit`, so we're in the legacy "fit" mode that wastes black bars on newer iPads.
**Citations:**
- https://medium.com/@developerr.ayush/understanding-env-safe-area-insets-in-css-from-basics-to-react-and-tailwind-a0b65811a8ab — env() syntax
- https://developer.apple.com/documentation/uikit/uiview/safeareainsets — Apple's authoritative safe-area definition
- https://www.w3tutorials.net/blog/blog/is-viewport-fit-cover-no-longer-working-on-the-ios-safari/ — known iOS 15 landscape touch dead-zone above safe area
**Mitigation:** Phase-1: `<meta viewport content="...,viewport-fit=cover">` plus add `padding-left: env(safe-area-inset-left); padding-right: env(safe-area-inset-right); padding-top: env(safe-area-inset-top);` to `#app` or the top-level grid; pad `#timeline` bottom with `env(safe-area-inset-bottom)`. Be aware of the documented landscape touch dead-zone above the safe area inset — keep no interactive controls in that band.
**Affected files / areas:** `index.html` (viewport meta, `#app` grid CSS), Phase-2 bottom-sheet component must inherit the bottom inset.

### P007 — `100vh` collapses on soft-keyboard show; need `dvh` + `visualViewport` listener

**Severity:** High
**Phase affected:** 1
**Symptom:** User taps the "Rename bone" input in the Inspector. The keyboard appears, our `height: 100vh` grid does not reflow, and the input the user is typing into is hidden under the keyboard. Naming bones is the literal Phase-2 unlock for mirror/symmetry/lipsync; this kills it.
**Root cause:** Mobile Safari computes `vh` against the *fully-collapsed* chrome viewport regardless of actual visible height; the soft keyboard does NOT trigger reflow on iPad in either orientation in older versions, and in iOS 26 there's a new fixed-positioning regression. The dynamic units (`svh`, `lvh`, `dvh`) account for the keyboard correctly, and `window.visualViewport` lets us read the keyboard-aware height.
**Citations:**
- https://dev.to/maciejtrzcinski/100vh-problem-with-ios-safari-3ge9 — canonical write-up
- https://bugs.webkit.org/show_bug.cgi?id=265578 — "Visual viewport height updated late when Safari UI is expanded"
- https://developer.apple.com/forums/thread/800125 — iOS 26 `visualViewport.offsetTop` regression
**Mitigation:** Replace `height: 100vh` on `html, body, #app` with `height: 100dvh`. Listen on `window.visualViewport.addEventListener('resize', ...)` and update a CSS custom property `--vh-real` for any nested element that uses absolute heights (the bottom-sheet detents in Phase 2). If a text input opens *over* the bottom sheet, `scrollIntoView({ block: 'center' })` after a 50 ms timeout.
**Affected files / areas:** `index.html` (CSS for `html, body, #app`), Phase-2 bottom-sheet, `src/ui/Inspector.js` (text inputs).

### P008 — IndexedDB quota story is rosy *until* ITP evicts the origin after 7 days inactive

**Severity:** High
**Phase affected:** 2
**Symptom:** User makes a character, doesn't open MMP for two weeks, comes back to find their project gone. Or: user installs MMP from a CDN domain that ITP classifies as cross-site tracker, and storage is partitioned & capped at 7 days from script-set.
**Root cause:** WebKit lets origins use up to 60% of disk per origin / 80% overall (Safari 17+), but enforces an LRU-style eviction: an origin with no user interaction in the previous 7 days has its IDB/Cache/OPFS data deleted *together*, atomically. Persistent storage avoids this only if WebKit's heuristics grant it — currently "is a Home Screen Web App" is the main path.
**Citations:**
- https://webkit.org/blog/14403/updates-to-storage-policy/ — authoritative; quotes the 60/80% split and LRU eviction
- https://bugs.webkit.org/show_bug.cgi?id=199614 — the historical 500 MB cap and its resolution
- https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria — eviction semantics
**Mitigation:** (a) Phase 2's "multiple projects" flow should call `navigator.storage.persist()` after the first save; (b) prompt the user to "Add to Home Screen" once they have ≥1 project, because the standalone Web App is the path WebKit grants persistent mode automatically; (c) on every project save, also write a small "last-saved-at" timestamp to `localStorage` (different bucket, different eviction rule) so a returning user can be told "your project is older than 7 days, you may have lost it" instead of silently restoring `null`.
**Affected files / areas:** New `src/data/Storage.js` (IDB wrapper), `src/data/Persistence.js`, `src/main.js` (PWA install prompt path).

### P009 — Pointer Events on iPad: pen blocks touch and vice-versa, palm rejection is OS-level only

**Severity:** High
**Phase affected:** 1
**Symptom:** User starts drawing a polygon with Pencil, rests their palm — sometimes the palm aborts the stroke, sometimes the Pencil events stop coming until the palm is lifted. With two fingers down + Pencil, the pinch-zoom and the draw-stroke interleave nondeterministically.
**Root cause:** WebKit gates Pointer Events through a single active pointer hierarchy: when `pointerType === 'pen'` is active, subsequent `touch` pointerdowns are suppressed (palm rejection), but the reverse also holds — a touch in progress will suppress Pencil events until lifted. There's no JS knob; this is below the API. Additionally `pointerenter` fires with `pointerType === 'mouse'` even when the input is actually touch.
**Citations:**
- https://bugs.webkit.org/show_bug.cgi?id=214609 — "Safari on iOS fires pointerenter with mouse pointerType in addition to touch"
- https://www.javaspring.net/blog/javascript-touch-event-distinguishing-finger-vs-apple-pencil/ — Pencil-vs-finger detection (`touchType === 'stylus'` on legacy Touch Events)
- https://developer.apple.com/forums/thread/773213 — Apple-acknowledged Pointer Events oddities
**Mitigation:** Maintain a `Map<pointerId, PointerSnapshot>` keyed on `pointerdown`, drop entries on `pointercancel` *and* `pointerup` (both reachable), and treat *only* the first-down `pen` as the drawing pointer when any `pen` is in the map. For pinch, require ≥2 `touch` pointers and ignore mixed `pen+touch`. Don't trust `pointerenter` — only act on down/up/move.
**Affected files / areas:** `src/input/MouseHandler.js` (will become PointerHandler), `src/ui/ComposeViewport.js`, `src/input/PolyDrawTool.js`, `src/input/BoneTool.js`, `src/input/VertexEditTool.js`.

### P010 — `pointercancel` MUST be wired — orientation flip and system gestures fire it

**Severity:** High
**Phase affected:** 1
**Symptom:** User rotates the iPad mid-stroke, OS rejects the gesture, our polygon-draw is left in mid-stroke state (the next `pointerdown` extends the previous polygon instead of starting fresh). Same on incoming-call dialog, on screenshot 3-finger swipe, on app-switcher invocation.
**Root cause:** When iOS pre-empts a pointer (orientation change, system modal, system gesture detected), it dispatches `pointercancel` instead of `pointerup`. The current Mouse-event-based handlers (`MouseHandler.js`, `ComposeViewport.js`) listen for `mouseup` only — `pointercancel` will not fire `mouseup`.
**Citations:**
- https://developer.mozilla.org/en-US/docs/Web/API/Pointer_events/Multi-touch_interaction — `pointercancel` semantics
- https://blog.carlosrojas.dev/the-complete-guide-to-pointer-events-21e44b2f9da0 — quote on "exclusive reliance on pointerup leads to inconsistent state"
- https://www.w3.org/TR/pointerevents/ — W3C spec
**Mitigation:** Treat `pointercancel` as a hard rollback: drop the in-flight polygon point list, abandon any partially-laid bone, clear `_panning` state. Every tool with a multi-event in-flight gesture (`PolyDrawTool`, `BoneTool`, `VertexEditTool`, `WeightPaintTool`, the pan/zoom in both viewports) needs an explicit `onPointerCancel` handler.
**Affected files / areas:** `src/input/PolyDrawTool.js`, `src/input/BoneTool.js`, `src/input/VertexEditTool.js`, `src/input/WeightPaintTool.js`, `src/input/MouseHandler.js`, `src/ui/ComposeViewport.js`.

### P011 — System gestures (4/5-finger app switch, edge swipes) cannot be blocked from web

**Severity:** Medium
**Phase affected:** 1
**Symptom:** User goes to pinch-zoom with 3 fingers (because we documented a 3-finger redo) — sometimes the 4th finger drifts on and iPadOS pops them into App Switcher. Edge-swipes from screen top open Control Center; from bottom edge open the Home indicator pull-up; the right-edge-swipe-back gesture pops MMP back to the previous tab if we're inside Safari (not standalone).
**Root cause:** iPadOS reserves 4-finger and 5-finger gestures system-wide; no `preventDefault()`, no Pointer-Events override, and there is no user-facing setting to disable them on iPad (only iPhone has partial knobs in Accessibility). Edge swipes on the right/left for browser nav can be blocked *only* by `preventDefault()` on `touchstart` with `passive: false` *and* only when the touch is far enough from the edge — close to the edge iOS pre-empts.
**Citations:**
- https://discussions.apple.com/thread/253186144 — "Can you disable four finger swipe gesture?" — Apple confirms no
- https://pqina.nl/blog/blocking-navigation-gestures-on-ios-13-4/ — touchstart preventDefault threshold technique for back-swipe
- https://medium.com/@joelmalone/prevent-edge-swipe-gestures-in-your-html-game-but-only-in-safari-fba815a529a2 — caveats
**Mitigation:** Design the gesture vocabulary to **stop at 3 fingers** (the touch-UX agent should ratify this — it's their domain) and ensure 3-finger gestures activate only after the OS has had a chance to claim them (~120 ms hold). Add a touchstart-edge guard that calls `preventDefault()` for touches within 20 px of the screen edges to block accidental back-swipe in Safari. Recommend "Add to Home Screen" — standalone PWAs avoid the right/left-edge-swipe-back behaviour entirely.
**Affected files / areas:** Phase-2 QuickMenu radial, Phase-2 Settings → Gesture Cheat-Sheet, `src/ui/ComposeViewport.js` (edge-swipe guard).

### P012 — Apple Pencil hover events arrive as `pointerType === 'pen'` *without* `buttons`

**Severity:** Medium
**Phase affected:** 3
**Symptom:** On iPad Pro 11" (4th gen) / 12.9" (6th gen) with Pencil 2, the user hovers and our app behaves as if they're already drawing — phantom points get laid, hover preview UI doesn't show.
**Root cause:** iPadOS 16.4+ supports Pencil hover and reports it through Pointer Events as `pointermove` with `pointerType === 'pen'`, but `buttons === 0` and `pressure === 0`. Apps that don't check `buttons` treat the hover as an active stroke.
**Citations:**
- https://techcrunch.com/2023/03/27/apple-discusses-ipados-16-4s-new-pencil-hover-features/ — Apple confirms hover ships in 16.4
- https://developer.apple.com/documentation/uikit/adopting-hover-support-for-apple-pencil — native semantic (same source signal underneath)
- https://developer.apple.com/forums/thread/689375 — pointermove report rate (240Hz/120Hz) detail
**Mitigation:** Every tool's `onPointerMove` must guard on `e.buttons > 0 || e.pressure > 0` before mutating state. Hover is a **win** for the Phase-3 "Inspector intelligence" recipe ("Add mouth bone here?") — pre-show the recipe target where the pen tip is currently 12 mm above. Don't fight it, just gate the drawing branch.
**Affected files / areas:** `src/input/PolyDrawTool.js`, `src/input/BoneTool.js`, Phase-3 Inspector hint overlay.

### P013 — Pencil 2 / Pencil Pro double-tap is system-owned; no web API

**Severity:** Low
**Phase affected:** 3
**Symptom:** User double-taps the Pencil expecting to flip to eraser; nothing happens. Procreate users will reflexively try this and complain.
**Root cause:** The double-tap is delivered to native apps through `UIPencilInteraction` and is *not* exposed to web content. WebKit has no API surface for it; no Pointer Events flag fires.
**Citations:**
- https://developer.apple.com/documentation/applepencil/handling-double-taps-from-apple-pencil — native-only
- https://developer.apple.com/forums/thread/133528 — confirmed no web hook
**Mitigation:** Document in the Phase-2 Gesture Cheat-Sheet that Pencil double-tap is not supported on the web; surface an on-screen Eraser/Undo toggle near the Pencil's resting hand. Re-evaluate only if a WKWebView wrapper path is ever taken (then it could be bridged via `webkit.messageHandlers`).
**Affected files / areas:** Documentation only in Phase 1; Phase-3 if we ship the cheat-sheet panel.

### P014 — `MAX_TEXTURE_SIZE` is 4096 on older iPads, 16384 on iPad Pro — we must runtime-query

**Severity:** High
**Phase affected:** 1
**Symptom:** User imports a 5000×5000 atlas on an iPad mini 5 (or any A12-era device); WebGL silently fails the `texImage2D` upload with `GL_INVALID_VALUE`, the atlas appears as a uniform colour, and the user blames "the rig tool is broken." No console error reaches the user.
**Root cause:** WebGL `MAX_TEXTURE_SIZE` is implementation-defined. Older iPads (A7–A11, iPad 7/8) report 4096; A12+ (iPad Pro 2018, iPad mini 5, iPad Air 3) report 16384; A14+ (iPad Air 4, iPad 9, iPad mini 6) report 16384 stably. Crash-on-max-allocation is also documented (see P003).
**Citations:**
- https://wonderlandengine.com/news/webgl-performance-safari-apple-vision-pro/ — confirms iOS Safari can crash at advertised limits
- https://webglfundamentals.org/webgl/lessons/webgl-cross-platform-issues.html — cross-platform guide
- https://forum.defold.com/t/supporting-4096x4096-textures-on-different-devices/11683 — community data points
**Mitigation:** On `initGL`, query `gl.getParameter(gl.MAX_TEXTURE_SIZE)` and store as `Renderer.maxTex`. On atlas import, if `bitmap.width > maxTex || bitmap.height > maxTex`, downsample via a 2D canvas to `min(maxTex, 4096)` (the practical safe ceiling — never trust the advertised cap, per Wonderland's note). Toast the user that a downsample happened. Defend the runtime budget separately from the static cap.
**Affected files / areas:** `src/gl/context.js` (query at init), `src/gl/TextureManager.js` (`uploadAtlas` guard), `src/main.js` (`loadAtlasFile` warning toast).

### P015 — WebGL2 `MAX_VERTEX_UNIFORM_VECTORS` may not fit our 9-mat3-per-bone palette

**Severity:** Medium
**Phase affected:** 2
**Symptom:** A character with many bones (Phase 2 mirror-aware Auto-Rig produces 12–24 bones; multi-character scenes in Phase 3 will push higher) renders incorrectly: arms move with the wrong bone, or the shader fails to link with `Too many uniform vectors`.
**Root cause:** `Renderer.js` currently uniforms `u_bones[0]` as a packed `mat3` palette — each `mat3` consumes 3 vec4 slots so the budget is `floor(MAX_VERTEX_UNIFORM_VECTORS / 3)`. WebGL2's spec minimum is 256 vectors, so the floor is ~85 bones; in practice Safari reports 256–1024 across hardware. The risk is amplified by anything else we put in the vertex shader uniforms (the proj/view mats take 6 vec4 between them, so the real palette ceiling is `(reported - 6) / 3`).
**Citations:**
- https://www.lambdatest.com/web-technologies/webgl2-safari — WebGL2 baseline + Safari notes
- https://webgl2fundamentals.org/webgl/lessons/webgl-cross-platform-issues.html — cross-platform limits
- https://developer.apple.com/documentation/webkitjs/webglrenderingcontextbase/1629339-max_vertex_uniform_vectors — Apple's exposed parameter
**Mitigation:** (a) Phase-1 telemetry: log `getParameter(MAX_VERTEX_UNIFORM_VECTORS)` to debug.js, store as `Renderer.maxBones = floor((n-6)/3)`. (b) In `BoneHierarchy.buildSkinPalette`, hard-cap at `maxBones`; if the project exceeds it, fall back to a UBO (WebGL2 has `MAX_UNIFORM_BUFFER_BINDINGS` and 16 KB UBO minimum — ~440 mat3 there). (c) Multi-character scenes in Phase 3 must split palette per character (separate draw calls).
**Affected files / areas:** `src/gl/Renderer.js` (`u_bones[0]` upload), `src/core/BoneHierarchy.js` (`buildSkinPalette`), `src/gl/shaders/mesh.vert.glsl` (the uniform decl).

### P016 — `highp` precision in fragment shader not guaranteed; `getShaderPrecisionFormat` is buggy

**Severity:** Medium
**Phase affected:** 1
**Symptom:** Fragment shader fails to compile on some older A-series iPads, leaving a black canvas. Or compiles but produces visible banding/jitter at high zoom because it silently downgraded to `mediump`.
**Root cause:** WebGL fragment shaders are required to support `mediump`; `highp` is *optional* in WebGL1, mandatory in WebGL2. Even on WebGL2 hardware, Safari has shipped a bug where `gl.getShaderPrecisionFormat()` returns wrong values on iPhone (April 2020 onward). For float textures (Phase 3 weight-painting heatmap), iOS requires `highp sampler2D` or you get lowp samples back.
**Citations:**
- https://webglfundamentals.org/webgl/lessons/webgl-precision-issues.html — precision rules
- https://github.com/ashima/webgl-noise/issues/25 — Safari `mediump` correctness bug
- https://github.com/defold/defold/issues/10552 — `highp` required for float textures
**Mitigation:** Pin precision explicitly with `#ifdef GL_FRAGMENT_PRECISION_HIGH` preamble in every fragment shader, defaulting to `highp` and falling back to `mediump`. For float textures used by Phase-3 weight-paint heatmap, use `highp sampler2D` unconditionally (we only need this on iPad-class hardware and they all support it).
**Affected files / areas:** `src/gl/shaders/mesh.frag.glsl`, `src/gl/shaders/bone.frag.glsl`, `src/gl/shaders/bg.frag.glsl`, Phase-3 weight-paint shader.

### P017 — `navigator.share()` with files limited to ~100 MB and MP4-only on iOS

**Severity:** High
**Phase affected:** 2
**Symptom:** User taps "Share GIF" in Phase 2's social-export flow. The native share sheet either errors silently, errors with `NotAllowedError`, or — for a long-rendered GIF — never opens. WebM output (which we'd otherwise default to from `MediaRecorder`) is rejected by share targets.
**Root cause:** WebKit's Web Share Level 2 supports files, but only when invoked from a *user activation*, and the share sheet rejects blobs larger than ~100 MB or with codecs iOS won't natively render. iOS's `MediaRecorder` writes only MP4 (H.264 + AAC) — WebM is not produced and would not share cleanly anyway.
**Citations:**
- https://blog.bitsrc.io/sharing-files-from-ios-15-safari-to-apps-using-web-share-c0e98f6a4971 — iOS 15+ file-share patterns
- https://webkit.org/blog/11353/mediarecorder-api/ — WebKit MediaRecorder ships MP4 only
- https://w3c.github.io/web-share/ — spec; `canShare({files})` gate
**Mitigation:** (a) Always gate with `if (!navigator.canShare?.({ files: [blob] })) { fallback to download; }`; (b) prefer MP4 for video export, GIF for sub-10 MB outputs, drop WebM (cannot record AND share-out on iOS); (c) keep blobs under 100 MB by capping export resolution × duration; (d) re-affirm the Phase-2 line "GIF / WebM / MP4 export with aspect-ratio presets" should drop WebM from the iOS path (other-agents on data/export own this — flag only).
**Affected files / areas:** Phase-2 export module (does not exist yet), share button in toolbar.

### P018 — `navigator.clipboard.write(Blob)` needs synchronous user activation; loses it on `await`

**Severity:** Medium
**Phase affected:** 2
**Symptom:** "Copy frame to clipboard" feature feels broken: after the user taps the Copy button, the canvas render → encode pipeline `await`s, and by the time we call `clipboard.write()` Safari has decided the user gesture expired (~1 second) and throws `NotAllowedError`.
**Root cause:** WebKit ties clipboard writes to the synchronous user-gesture window. Any `await` before the write breaks the chain. Image MIME support is limited to `image/png` for write; reads support text/HTML/png/uri-list only.
**Citations:**
- https://webkit.org/blog/10855/async-clipboard-api/ — official semantics
- https://medium.com/@hailieejkim/safari-clipboard-errors-notallowederror-and-typeerror-fixes-e9c23becd856 — common failure pattern
- https://github.com/w3c/clipboard-apis/issues/182 — spec-level interoperability concern
**Mitigation:** Pre-render the share-image *eagerly* on selection change (debounced, into a held Blob), then on Copy-tap call `clipboard.write([new ClipboardItem({ 'image/png': blob })])` synchronously — no `await` between the click and the write. If we need to await (large render), use the Promise-based ClipboardItem constructor: `new ClipboardItem({ 'image/png': renderPromise })` — Safari 13.1+ honours this.
**Affected files / areas:** Phase-2 export module, future Copy-to-clipboard chip.

### P019 — HEIC photos from the user's Photos library do not decode in any browser

**Severity:** Medium
**Phase affected:** 1
**Symptom:** User picks a photo from Photos as the atlas. If the photo was shot in HEIC (Apple's default since iOS 11) and iOS chooses to upload it raw (depends on host capability advertisement), `createImageBitmap` rejects with `InvalidStateError` and we show no atlas.
**Root cause:** No browser, including Safari, decodes HEIC in `<img>`/`createImageBitmap`. iOS will sometimes transcode to JPEG for `<input type="file">` and sometimes pass through .heic depending on the form's `accept` and host behaviour. There is no way to be sure ahead of time.
**Citations:**
- https://news.ycombinator.com/item?id=23260987 — community confirms zero browser HEIC support
- https://alexcorvi.github.io/heic2any/ — client-side heic2any (libheif WASM) workaround
- https://upsidelab.io/blog/handling-heic-on-the-web — server-side path
**Mitigation:** Set `accept="image/png,image/jpeg,image/webp"` on `#file-atlas` — this *hints* iOS to transcode HEIC → JPEG before upload, though it's not guaranteed. On `createImageBitmap` failure detect the MIME or filename `.heic` and lazy-load `heic2any` (~700 KB WASM) only on first failure to transcode in-browser. Document HEIC limitation in onboarding.
**Affected files / areas:** `index.html` (file input `accept`), `src/main.js` (`loadAtlasFile` try/catch with HEIC fallback), new optional `heic2any` dep.

### P020 — ProMotion 120 Hz is off by default in Safari; our smoothing slider tops out at 60 fps

**Severity:** Low
**Phase affected:** 2
**Symptom:** Phase-2 Procreate-style Perform mode (live REC) records pointer samples at 60 Hz on iPad Pro 11"/12.9" despite the hardware supporting 240 Hz Pencil + 120 Hz display, so motion-smoothed output is rougher than competitor apps.
**Root cause:** Safari pins `requestAnimationFrame` to 60 Hz by default on ProMotion displays for battery; the "Prefer Page Rendering Updates near 60fps" Feature Flag must be **disabled** for 120 Hz RAF. Pencil `pointermove` still arrives at 240 Hz independent of RAF (the high-rate path is the input layer, not the render layer).
**Citations:**
- https://bugs.webkit.org/show_bug.cgi?id=173434 — long-running tracking issue
- https://www.macrumors.com/how-to/enable-smoother-120hz-browsing-in-safari/ — current status confirmation
- https://developer.apple.com/forums/thread/689375 — 240Hz pointermove available regardless
**Mitigation:** Decouple input capture from RAF. Capture `pointermove` samples directly into a ring buffer at native event rate (240 Hz Pencil on supported iPads, ~120 Hz touch on most). Smooth in JS at sample-time, render at RAF rate. Document in Phase-3 Settings: "If your iPad supports ProMotion, enable Settings → Apps → Safari → Advanced → Feature Flags → Prefer Page Rendering Updates near 60fps OFF".
**Affected files / areas:** Phase-2 REC button, `src/state/AnimationState.js` (sampling clock), `src/main.js` RAF loop.

### P021 — Audio context blocked until first user gesture; `AudioContext.state === 'suspended'` until then

**Severity:** Medium
**Phase affected:** 3
**Symptom:** Phase-3 lipsync import or audio-import feature: user picks an MP3, we new-up an `AudioContext`, decode, and… nothing plays. `state` stays `suspended`. Or it plays on the second tap but not the first.
**Root cause:** WebKit requires `AudioContext.resume()` to be called *during* a user gesture; constructing the context outside one is fine but it stays suspended. Backgrounding the tab also transitions to `interrupted`, which auto-resumes when foregrounded *only if the original audio was already approved*.
**Citations:**
- https://webrtchacks.com/autoplay-restrictions-and-webrtc/ — modern policy survey
- https://developer.mozilla.org/en-US/docs/Web/Media/Guides/Autoplay — MDN canonical
- https://www.mattmontag.com/web/unlock-web-audio-in-safari-for-ios-and-macos — practical pattern
**Mitigation:** Defer `new AudioContext()` until the first canvas tap (existing `pointerdown` we already capture for tool selection). Call `audioContext.resume()` synchronously inside that gesture handler. On `visibilitychange` → `visible`, call `resume()` once more (cheap if already running).
**Affected files / areas:** Phase-3 audio module, `src/main.js` (gesture-unlock hook).

### P022 — `<input type="file">` is the *only* file-import path; no File System Access pickers

**Severity:** Medium
**Phase affected:** 1
**Symptom:** Power users expect "Open recent" / "Reopen on a folder" workflows like Procreate / ToonSquid native apps. They will not exist; every project re-open is a fresh `<input type=file>` pick or restoration from IDB.
**Root cause:** Safari ships only the OPFS half of the File System API. `showOpenFilePicker`, `showSaveFilePicker`, `showDirectoryPicker`, and any handle-persistence path are absent on iOS in every version. Apple has not committed to shipping them.
**Citations:**
- https://www.testmuai.com/learning-hub/file-system-access-api-browser-support/ — support tables (Chrome 86+ only)
- https://github.com/Fyrd/caniuse/issues/6182 — caniuse community thread
- https://webkit.org/blog/12257/the-file-system-access-api-with-origin-private-file-system/ — WebKit explicitly OPFS-only
**Mitigation:** Build the Phase-2 "Multiple Projects" picker as an *in-app* list backed by OPFS (~38 GB quota on iPad per Storage estimate) or IndexedDB, NOT by directory handles. Export is a click `<a download>` and re-import is a click `<input type=file>` round-trip. Mock the experience to feel native using the in-app list.
**Affected files / areas:** Phase-2 project picker (does not exist yet), `src/data/Persistence.js`.

### P023 — Service Worker + Web App Manifest required for any offline use; no `beforeinstallprompt`

**Severity:** Low
**Phase affected:** 2
**Symptom:** First-time iPad user opens MMP, the app works once, then they go offline (plane/train) on a return session — nothing loads. We can't show an "Install on Home Screen" automatic banner like Android does.
**Root cause:** WebKit supports Service Workers and `display: standalone` PWA install since iOS 16.4 (`beforeinstallprompt` finally landed) but the install ceremony is still manual: Share → Add to Home Screen. Apple does not auto-prompt. Standalone is the only `display-mode` value WebKit honours. EU/DMA builds open the PWA in a Safari tab without push.
**Citations:**
- https://www.magicbell.com/blog/pwa-ios-limitations-safari-support-complete-guide — 2025/2026 PWA limits
- https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable — installability requirements
- https://firt.dev/notes/pwa-ios/ — Maximiliano Firtman's running tracker
**Mitigation:** Ship a minimal service worker that caches the app shell (index.html, main.js bundle, shader sources, icons) — Workbox-style precache. Ship a `manifest.webmanifest` with `display: standalone`, `start_url: "/"`, sized icons (180×180 for iOS apple-touch-icon, 192/512 for manifest). Build an "Install" UI: a one-time toast 3rd session in that says "Tap Share → Add to Home Screen" with an image. No `beforeinstallprompt` on iOS — don't gate on it.
**Affected files / areas:** New `public/manifest.webmanifest`, new `public/sw.js`, `index.html` `<link>` tags, `src/main.js` SW registration.

### P024 — Vite dev server module-script MIME and external-device access

**Severity:** Low
**Phase affected:** 1
**Symptom:** Dev wants to test on a physical iPad while running `vite` on their Mac. iPad either can't reach the dev server (Vite listens on `localhost` by default), or reaches it but Safari blocks `<script type="module">` because the dev-tunnel rewrites MIME type to `text/html`.
**Root cause:** Vite serves modules with the right MIME, but only when accessed via its configured host. iPad on the same LAN talking to `http://192.168.x.x:5173` will work only if `vite.config.js` has `server.host: true` (or `0.0.0.0`); without that, the dev server replies 404 for non-localhost requests and Safari surfaces the canonical "Failed to load module script: Expected a JavaScript module script but the server responded with a MIME type of 'text/html'". HMR over WS will further break without `server.hmr.host` set correctly.
**Citations:**
- https://github.com/vitejs/vite/issues/6032 — MIME error in dev
- https://vite.dev/guide/troubleshooting — Vite troubleshooting
- https://github.com/vitejs/vite/discussions/13910 — disallowed MIME on dev/preview
**Mitigation:** Set `server.host: true, server.hmr.host: '<dev-machine-LAN-ip>'` in `vite.config.js`. Document iPad-device-testing setup in a `CONTRIBUTING` note. Pin Vite at the v8 line we already have (`^8.0.1`); newer majors have changed module-script handling more than once.
**Affected files / areas:** `vite.config.js` (currently almost empty — only 104 bytes).

### P025 — SharedArrayBuffer requires COOP+COEP cross-origin isolation we don't have

**Severity:** Low
**Phase affected:** 3
**Symptom:** If we ever WASM-ify `magicCut`, the obvious speedup is `pthread`-style multithreading on WebAssembly. Without cross-origin isolation, threading is disabled and `SharedArrayBuffer` is `undefined` in iOS Safari ≥ 15.2.
**Root cause:** WebKit ships SAB only when the page is cross-origin isolated, which requires `Cross-Origin-Opener-Policy: same-origin` plus `Cross-Origin-Embedder-Policy: require-corp` (or `credentialless`) headers on the document and every embedded resource. Hosting on GitHub Pages or a generic static host that doesn't let you set custom headers will block this; CDN-served atlases must also send `Cross-Origin-Resource-Policy: cross-origin`.
**Citations:**
- https://web.dev/articles/coop-coep — definitive web.dev guide
- https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cross-Origin-Embedder-Policy — header semantics
- https://github.com/orgs/community/discussions/13309 — GitHub Pages cannot serve COOP/COEP, real constraint
**Mitigation:** If/when we ship a WASM `magicCut`, pick a hosting provider that lets us set COOP/COEP (Cloudflare Pages, Netlify, S3+CloudFront, never GitHub Pages). Single-thread WASM (no `pthread`, no SAB) works without the headers — start there. Avoid third-party CDN atlas hosting once we go isolated, or mark each CDN response `CORP: cross-origin`.
**Affected files / areas:** Phase-3 `magicCut` WASM module (does not exist yet), hosting config.

---

## 4. Summary table

| ID    | Title                                                                       | Severity | Phase | 1-line mitigation                                                                                                |
|-------|-----------------------------------------------------------------------------|----------|-------|------------------------------------------------------------------------------------------------------------------|
| P001  | WebGL context lost on backgrounding                                         | Blocker  | 1     | Wire `webglcontextlost`/`restored`; treat GL state as derived from `ProjectState`.                               |
| P002  | localStorage 5 MB quota explosion                                           | Blocker  | 1     | Move atlas + project to IndexedDB; keep only `lastOpenedProjectId` in localStorage.                              |
| P003  | iOS tab memory ~256–384 MB silent reload                                    | Blocker  | 1     | Cap atlas decode, resize via CSS not buffer realloc, single FBO reuse, budget telemetry.                         |
| P005  | `user-scalable=no` ignored; need `touch-action: none`                       | Blocker  | 1     | `touch-action: none` on every canvas, `manipulation` on chrome.                                                  |
| P006  | Notch / home-indicator overlap                                              | High     | 1     | `viewport-fit=cover` + `env(safe-area-inset-*)` on `#app` and timeline.                                          |
| P007  | `100vh` keyboard collapse                                                   | High     | 1     | Switch to `dvh`, listen to `visualViewport.resize`.                                                              |
| P008  | IndexedDB ITP 7-day eviction                                                | High     | 2     | Call `storage.persist()`, prompt Home-Screen install, track last-saved-at.                                       |
| P009  | Pen vs touch mutual blocking                                                | High     | 1     | First-down `pen` wins draw; pinch requires ≥2 `touch`; track `pointerId` map.                                    |
| P010  | `pointercancel` rollback                                                    | High     | 1     | Every tool implements `onPointerCancel` as hard rollback.                                                        |
| P014  | `MAX_TEXTURE_SIZE` 4096 on older iPads                                      | High     | 1     | Runtime-query, downsample atlas to `min(maxTex, 4096)`.                                                          |
| P017  | `navigator.share` files: MP4-only, ≤100 MB                                  | High     | 2     | `canShare()` gate, MP4 + GIF only, cap export size.                                                              |
| P004  | `createImageBitmap` leak                                                    | Medium   | 1     | Always `.close()`, null out before re-decode, prefer `<img>` for thumbnails.                                     |
| P011  | System gestures un-blockable                                                | Medium   | 1     | Cap vocabulary at 3 fingers, edge-swipe guard, prefer standalone PWA.                                            |
| P012  | Pencil hover phantom strokes                                                | Medium   | 3     | Guard tools on `buttons > 0 || pressure > 0`.                                                                    |
| P015  | `MAX_VERTEX_UNIFORM_VECTORS` palette ceiling                                | Medium   | 2     | Runtime-cap palette, fall back to UBO when exceeded.                                                             |
| P016  | Fragment `highp` not guaranteed                                             | Medium   | 1     | `GL_FRAGMENT_PRECISION_HIGH` preamble in every fragment shader.                                                  |
| P018  | Clipboard write loses user gesture on `await`                               | Medium   | 2     | Eager-render the blob; pass `Promise<Blob>` into ClipboardItem.                                                  |
| P019  | HEIC photos undecodable                                                     | Medium   | 1     | `accept="image/png,image/jpeg,image/webp"`, lazy `heic2any` fallback.                                            |
| P021  | AudioContext suspended until gesture                                        | Medium   | 3     | Defer construction to first canvas tap; `resume()` synchronously inside.                                         |
| P022  | No File System Access pickers                                               | Medium   | 1     | In-app project list on OPFS/IDB; `<input type=file>` and `<a download>` only.                                    |
| P013  | Pencil double-tap unavailable on web                                        | Low      | 3     | Document; surface on-screen toggle near resting hand.                                                            |
| P020  | ProMotion 120 Hz off by default                                             | Low      | 2     | Decouple input sampling (240 Hz native) from RAF render.                                                         |
| P023  | No `beforeinstallprompt` on iOS                                             | Low      | 2     | Manifest + SW shell-precache + manual "Add to Home Screen" coachmark.                                            |
| P024  | Vite dev server iPad LAN MIME                                               | Low      | 1     | `server.host: true`, document dev-machine LAN setup.                                                             |
| P025  | SharedArrayBuffer needs COOP+COEP                                           | Low      | 3     | Single-thread WASM until host supports headers; never GitHub Pages.                                              |

Severity counts: **4 Blocker / 7 High / 9 Medium / 5 Low** (25 total).

---

## 5. Citations index

### WebGL / GPU / Memory
- WebKit bug 261331 — WebGL context lost on backgrounding: https://bugs.webkit.org/show_bug.cgi?id=261331
- WebKit bug 262628 — iOS 17 follow-up: https://bugs.webkit.org/show_bug.cgi?id=262628
- WebKit bug 219780 — canvas resize leak: https://bugs.webkit.org/show_bug.cgi?id=219780
- WebKit bug 229825 — `createImageBitmap` leak: https://bugs.webkit.org/show_bug.cgi?id=229825
- Three.js forum — context lost discussion: https://discourse.threejs.org/t/context-lost-when-backgrounding-safari-on-ios-17-developer-beta-8/55772
- Apple Developer Forums — browser memory limit on iOS: https://developer.apple.com/forums/thread/741624
- Unity discussions — WebGL memory increment crash: https://discussions.unity.com/t/webgl-memory-increment-issue-and-crash-on-ios/894771
- Wonderland Engine — WebGL performance on Safari & Vision Pro: https://wonderlandengine.com/news/webgl-performance-safari-apple-vision-pro/
- WebGL Fundamentals — cross-platform issues: https://webglfundamentals.org/webgl/lessons/webgl-cross-platform-issues.html
- WebGL2 Fundamentals — cross-platform issues: https://webgl2fundamentals.org/webgl/lessons/webgl-cross-platform-issues.html
- Apple docs — MAX_VERTEX_UNIFORM_VECTORS: https://developer.apple.com/documentation/webkitjs/webglrenderingcontextbase/1629339-max_vertex_uniform_vectors
- Apple docs — MAX_TEXTURE_SIZE: https://developer.apple.com/documentation/webkitjs/webglrenderingcontextbase/1628953-max_texture_size
- LambdaTest — WebGL2 Safari support tables: https://www.lambdatest.com/web-technologies/webgl2-safari
- Defold forum — 4096 texture portability: https://forum.defold.com/t/supporting-4096x4096-textures-on-different-devices/11683
- WebGL Fundamentals — precision issues: https://webglfundamentals.org/webgl/lessons/webgl-precision-issues.html
- ashima/webgl-noise issue #25 — Safari mediump bug: https://github.com/ashima/webgl-noise/issues/25
- Defold issue #10552 — highp required for float textures: https://github.com/defold/defold/issues/10552
- MDN — WebGL best practices: https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices

### Storage / Persistence
- WebKit blog — Updates to Storage Policy (Safari 17+): https://webkit.org/blog/14403/updates-to-storage-policy/
- WebKit blog — File System Access API with OPFS: https://webkit.org/blog/12257/the-file-system-access-api-with-origin-private-file-system/
- WebKit bug 199614 — iOS 13 IDB 500 MB regression and its fix: https://bugs.webkit.org/show_bug.cgi?id=199614
- MDN — Storage quotas and eviction criteria: https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria
- MDN — Origin Private File System: https://developer.mozilla.org/en-US/docs/Web/API/File_System_API/Origin_private_file_system
- TrackJS — QuotaExceededError catalogue: https://trackjs.com/javascript-errors/failed-to-execute-setitem-on-storage/
- RxDB — IndexedDB max storage size limits: https://rxdb.info/articles/indexeddb-max-storage-limit.html
- LambdaTest — File System Access API support: https://www.testmuai.com/learning-hub/file-system-access-api-browser-support/
- caniuse community issue — Safari filesystem-access tracker: https://github.com/Fyrd/caniuse/issues/6182

### Pointer / Touch / Pencil
- Pointer Events W3C spec: https://www.w3.org/TR/pointerevents/
- MDN — Pointer events multi-touch: https://developer.mozilla.org/en-US/docs/Web/API/Pointer_events/Multi-touch_interaction
- WebKit bug 214609 — pointerenter mouse type bug: https://bugs.webkit.org/show_bug.cgi?id=214609
- Apple Developer Forums — Pointer Events oddities: https://developer.apple.com/forums/thread/773213
- Apple Developer Forums — Pointer rate / Pencil 240Hz: https://developer.apple.com/forums/thread/689375
- Apple docs — Adopting hover support for Apple Pencil: https://developer.apple.com/documentation/uikit/adopting-hover-support-for-apple-pencil
- TechCrunch — Apple discusses iPadOS 16.4 Pencil hover: https://techcrunch.com/2023/03/27/apple-discusses-ipados-16-4s-new-pencil-hover-features/
- Apple Developer Forums — Pencil double-tap: https://developer.apple.com/forums/thread/133528
- Apple docs — Apple Pencil interactions: https://developer.apple.com/documentation/uikit/apple-pencil-interactions
- Carlos Rojas — Pointer Events complete guide: https://blog.carlosrojas.dev/the-complete-guide-to-pointer-events-21e44b2f9da0
- javaspring.net — finger vs Pencil detection: https://www.javaspring.net/blog/javascript-touch-event-distinguishing-finger-vs-apple-pencil/

### Viewport / Gestures / Safe area
- Luke Plant blog — user-scalable=no killed on iOS 10: https://lukeplant.me.uk/blog/posts/you-can-stop-using-user-scalable-no-and-maximum-scale-1-in-viewport-meta-tags-now/
- Bugzilla 1340064 — Firefox iOS 10 changelog mirror: https://bugzilla.mozilla.org/show_bug.cgi?id=1340064
- Apple Developer Forums — viewport user-scalable: https://developer.apple.com/forums/thread/52553
- Apple docs — safeAreaInsets: https://developer.apple.com/documentation/uikit/uiview/safeareainsets
- Medium — env() safe-area-insets explained: https://medium.com/@developerr.ayush/understanding-env-safe-area-insets-in-css-from-basics-to-react-and-tailwind-a0b65811a8ab
- w3tutorials — viewport-fit=cover on notched iOS Safari: https://www.w3tutorials.net/blog/blog/is-viewport-fit-cover-no-longer-working-on-the-ios-safari/
- 100vh problem write-up: https://dev.to/maciejtrzcinski/100vh-problem-with-ios-safari-3ge9
- WebKit bug 265578 — visualViewport height update lag: https://bugs.webkit.org/show_bug.cgi?id=265578
- Apple Developer Forums — iOS 26 visualViewport regression: https://developer.apple.com/forums/thread/800125
- Apple Support — iPad advanced gestures: https://support.apple.com/guide/ipad/learn-advanced-gestures-ipadab6772b8/ipados
- Apple discussions — disable 4-finger swipe (no path): https://discussions.apple.com/thread/253186144
- PQINA — blocking navigation gestures on iOS 13.4: https://pqina.nl/blog/blocking-navigation-gestures-on-ios-13-4/
- Joel Malone — preventing edge swipes in HTML games: https://medium.com/@joelmalone/prevent-edge-swipe-gestures-in-your-html-game-but-only-in-safari-fba815a529a2
- Big Medium — iOS canvas vs OS gestures essay: https://bigmedium.com/ideas/ipad-ios5-gestures.html

### Networking / Sharing / Clipboard / Files
- WebKit blog — MediaRecorder API: https://webkit.org/blog/11353/mediarecorder-api/
- WebKit blog — Async Clipboard API: https://webkit.org/blog/10855/async-clipboard-api/
- W3C — Web Share API spec: https://w3c.github.io/web-share/
- Lee Martin — Sharing files from iOS 15 Safari: https://blog.bitsrc.io/sharing-files-from-ios-15-safari-to-apps-using-web-share-c0e98f6a4971
- MagicBell — PWA iOS limitations & Safari support [2026]: https://www.magicbell.com/blog/pwa-ios-limitations-safari-support-complete-guide
- W3C clipboard-apis issue 182 — clipboard user gesture interop: https://github.com/w3c/clipboard-apis/issues/182
- Medium — Safari clipboard NotAllowedError fixes: https://medium.com/@hailieejkim/safari-clipboard-errors-notallowederror-and-typeerror-fixes-e9c23becd856
- HN — HEIC browser support state: https://news.ycombinator.com/item?id=23260987
- heic2any — client-side HEIC converter: https://alexcorvi.github.io/heic2any/
- Upside Lab — Handling HEIC on the web: https://upsidelab.io/blog/handling-heic-on-the-web

### PWA / Standalone / Service Worker
- MDN — Making PWAs installable: https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable
- Maximiliano Firtman — iOS PWA tracker: https://firt.dev/notes/pwa-ios/

### Performance / Throttling / Audio
- WebKit bug 173434 — 120 Hz RAF: https://bugs.webkit.org/show_bug.cgi?id=173434
- MacRumors — Enable smoother 120 Hz Safari browsing: https://www.macrumors.com/how-to/enable-smoother-120hz-browsing-in-safari/
- WebRTC hacks — Autoplay restrictions: https://webrtchacks.com/autoplay-restrictions-and-webrtc/
- MDN — Autoplay guide: https://developer.mozilla.org/en-US/docs/Web/Media/Guides/Autoplay
- Matt Montag — Unlock Web Audio in Safari: https://www.mattmontag.com/web/unlock-web-audio-in-safari-for-ios-and-macos
- web.dev — COOP/COEP cross-origin isolation: https://web.dev/articles/coop-coep
- MDN — Cross-Origin-Embedder-Policy header: https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Cross-Origin-Embedder-Policy
- GitHub community discussion — COOP/COEP on GitHub Pages: https://github.com/orgs/community/discussions/13309

### Vite / Tooling
- Vite issue #6032 — module MIME error: https://github.com/vitejs/vite/issues/6032
- Vite discussion 13910 — disallowed MIME: https://github.com/vitejs/vite/discussions/13910
- Vite troubleshooting: https://vite.dev/guide/troubleshooting
