# 07d — Data, Persistence, Export & Sharing Risks (P076 – P100)

> Risk inventory for the **data lifecycle** of the iPad-first redesign. Owns problems P076–P100. Sibling docs: 07a (Safari/platform, P001–P025), 07b (engine, P026–P050), 07c (UX/touch, P051–P075).
>
> No code changes. All findings are mitigations at the planning / library-selection level.

## 1. Scope & method

This document focuses on the **data lifecycle** of MMP — project file format, on-device persistence, import / export, encoding to share-ready media, and any sync / external-storage surface. It deliberately avoids overlap with the engine doc (GL / mesh / IK math) and the platform doc (touch events, storage *quota*, viewport). Where storage shows up here it is about **what we persist and how we encode it**, not the raw quota math.

Sources consulted:

- The four files in `src/data/` (`schema.js`, `serializer.js`, `deserializer.js`, `Persistence.js`).
- `docs/PLAN-v2.md` for the Phase-2 export/share scope and the **groups** schema delta in `docs/04-research-groups.md`.
- **caniuse.com** for `createImageBitmap`, `MediaRecorder`, `WebCodecs`, `HEIF/HEIC`, `AVIF`, `Web Share`.
- **MDN** for `IDBOpenDBRequest`, `OPFS`, `data:` URL scheme, `Navigator.canShare()`, `StorageManager`.
- **WebKit blog** for Safari 17 storage policy + 7-day eviction.
- **GitHub READMEs** for `gifenc`, `gif.js`, `ffmpeg.wasm`, `heic2any`, `maxrects-packer`, `wawa-lipsync`.
- **Lottie spec** (lottie.github.io) for export-feasibility analysis.

## 2. Severity legend

| Tier | Meaning |
|---|---|
| **Blocker** | Phase 2 cannot ship without resolving this — silent data loss, format that doesn't open, export that crashes the tab. |
| **High** | Phase 2 ships but a meaningful slice of users (≥10%) will hit it within the first week. |
| **Medium** | Edge case affecting a smaller cohort or a slow leak (perf, storage, UX paper-cut). |
| **Low** | Polish / future-proofing. Worth tracking; safe to defer past Phase 2. |

---

## 3. Problems P076 – P100

### P076 — `project.version` is written but never checked on load

- **Severity:** Blocker
- **Phase affected:** Phase 2 (the moment any schema change ships)
- **Symptom:** A v1 project opened by a v2 build *appears* to load, but the parts tree silently treats every region as ungrouped; conversely a v2 project opened by an older PWA cache loads but loses `groups[]` because the deserializer never inspects `version` and `loadProject` is permissive.
- **Root cause:** `createProject()` in `src/data/schema.js:55` hard-codes `version: '1.0'` and the deserializer at `src/data/deserializer.js:8` does `JSON.parse → loadProject` with no version branching. There is also no `minVersion` / `maxVersion` envelope, so future formats become indistinguishable from corrupt input. SemVer guidance is to bump MAJOR on incompatible additions and gate read paths on it ([semver.org](https://semver.org/), [Snowplow SchemaVer](https://snowplow.io/blog/introducing-schemaver-for-semantic-versioning-of-schemas)).
- **Citations:**
  - https://semver.org/
  - https://snowplow.io/blog/introducing-schemaver-for-semantic-versioning-of-schemas
- **Mitigation:** Adopt **SchemaVer (MODEL-REVISION-ADDITION)** rather than semver — better fit for data formats than code. Add a **read gate**: refuse to load `version.major > app.supported`; auto-migrate when `version.major === app.supported && version < latest`. Always write `_app: { name, version, commit }` alongside `version` for forensics.
- **Affected files / areas:** `src/data/schema.js`, `src/data/deserializer.js`, future `migrations/` directory.

---

### P077 — No defined migration path when `groups` lands

- **Severity:** Blocker
- **Phase affected:** Phase 2 — groups is on the critical path
- **Symptom:** Existing users open the new build; their auto-saved project still serializes with `region.groupId === undefined` and `project.groups === undefined`. The Parts tree renders an empty hierarchy; bones/regions appear "lost" until the user rebuilds the rig.
- **Root cause:** The v1 schema in `src/data/schema.js:53-62` has no `groups: []` and regions / bones have no `groupId`. The redesign in `docs/PLAN-v2.md:54-70` adds three new fields with no upgrader.
- **Citations:**
  - https://dev.to/armstrong2035/9-differences-between-indexeddb-and-localstorage-30ai (additive vs breaking change classification)
  - https://www.dataexpert.io/blog/backward-compatibility-schema-evolution-guide
- **Mitigation:** Treat groups as a **purely additive** change → bump MINOR not MAJOR. On load, if `project.groups` is missing, synthesize `project.groups = []` and set `region.groupId = bone.groupId = null` (the documented "zero-group projects behave identically" guarantee from `04-research-groups.md`). Ship a one-shot **migrator function** registered in a `migrations/v1_to_v2.js` table keyed by `fromVersion`. Re-save in v2 form on first edit so the upgrade is sticky.
- **Affected files / areas:** `src/data/schema.js`, `src/data/deserializer.js`, new `src/data/migrations/`.

---

### P078 — localStorage → IndexedDB migration risks silent loss of the single existing save

- **Severity:** Blocker
- **Phase affected:** Phase 2 ("Multiple projects in IndexedDB" line item)
- **Symptom:** First load of the new build: the old `mmp.project.v1` / `mmp.atlas.v1` keys are still in localStorage but the picker reads IndexedDB and shows "No projects." The user assumes their work is gone and clears storage; the localStorage rows are then unreachable.
- **Root cause:** `Persistence.js` writes only to `localStorage` (`PROJECT_KEY = 'mmp.project.v1'`, `ATLAS_KEY = 'mmp.atlas.v1'`). The Phase-2 picker reads from a new IndexedDB store. Without an **eager one-time migration on app boot**, the two stores diverge. iD's history did the same migration; their bug tracker documents the trap: keep a `localStorage` shim alongside `idb-keyval` for one release ([openstreetmap/iD #11160](https://github.com/openstreetmap/iD/issues/11160)).
- **Citations:**
  - https://github.com/openstreetmap/iD/issues/11160
  - https://xon5.medium.com/replacing-localstorage-with-indexeddb-2e11a759ff0c
- **Mitigation:** On app boot, **before** the picker mounts, run a synchronous migrator: if `localStorage['mmp.project.v1']` exists and no IndexedDB record with the same key exists, create an "Imported from auto-save" record in IndexedDB. Only after the IDB write commits do we delete the localStorage keys. Show a toast: "Restored your previous project." Keep the localStorage keys as a **read-only fallback** for two minor versions.
- **Affected files / areas:** `src/data/Persistence.js` → split into `LocalStorageAdapter` + `IndexedDBAdapter`; new `src/data/migrations/localstorage_to_idb.js`.

---

### P079 — `onupgradeneeded` callbacks have no rollback path

- **Severity:** High
- **Phase affected:** Phase 2 onward
- **Symptom:** A v2 → v3 IndexedDB schema migration throws partway through (e.g., a cursor read on a corrupted record). IndexedDB has no transactional rollback semantics across `onupgradeneeded` boundaries — the version bump has already committed, but the data is in an in-between state. Subsequent opens succeed against the new version but see partial data.
- **Root cause:** IndexedDB version-change transactions are atomic only within a single `onupgradeneeded` callback. If you do per-record copies and one cursor fails, the transaction aborts and the *whole* migration is undone — but if you commit and *then* delete the old store in a follow-up version-change, you've lost the rollback path ([MDN: upgradeneeded](https://developer.mozilla.org/en-US/docs/Web/API/IDBOpenDBRequest/upgradeneeded_event), [dev.to: handling upgrade conflicts](https://dev.to/ivandotv/handling-indexeddb-upgrade-version-conflict-368a)).
- **Citations:**
  - https://developer.mozilla.org/en-US/docs/Web/API/IDBOpenDBRequest/upgradeneeded_event
  - https://dev.to/ivandotv/handling-indexeddb-upgrade-version-conflict-368a
- **Mitigation:** Use the **copy-not-mutate** pattern: every `onupgradeneeded` creates *new* object stores (`projects_v3`) and leaves the old ones untouched until a follow-up app release proves the new store works. Wrap with `idb` (Jake Archibald's promise-wrapper) which surfaces transaction abort cleanly. Implement `onblocked` to warn the user to close other tabs (see also P099).
- **Affected files / areas:** new `src/data/IndexedDBAdapter.js`.

---

### P080 — Multi-project picker has no naming-conflict / "Untitled" strategy

- **Severity:** High
- **Phase affected:** Phase 2 (project picker)
- **Symptom:** User imports two `.mmp.json` files with the same internal name, or creates three new projects in a row. The picker shows "Untitled / Untitled / Untitled" with no way to disambiguate; deleting "the wrong Untitled" deletes the wrong work. Filename collisions on export are also unresolved (see P094).
- **Root cause:** Today the schema has **no project name** at all — `createProject()` returns an unnamed object and the export uses `project.atlas.filename` minus extension as a fallback. There is no project-level GUID, no `createdAt`, no `lastEditedAt`. The picker must invent metadata it doesn't have.
- **Citations:**
  - https://medium.com/@francesc/serialization-versioning-the-semantic-versioning-for-databases-eea5aece0355
  - https://github.com/openstreetmap/iD/issues/11160 (parallel naming-conflict experience)
- **Mitigation:** Add `project.id` (UUID), `project.name`, `project.createdAt`, `project.lastEditedAt`, `project.thumbnailDataUrl` (small 256x256 atlas crop) in the v2 schema migration. On duplicate names, append " (2)", " (3)" silently — same convention as macOS Finder. **Untitled handling:** name new projects "Untitled 1", "Untitled 2"… auto-incrementing per-device.
- **Affected files / areas:** `src/data/schema.js`, new `src/ui/ProjectPicker.js`.

---

### P081 — Project deletion has no soft-delete; users lose 30 minutes of work to a misfire

- **Severity:** High
- **Phase affected:** Phase 2 onward
- **Symptom:** iPad user long-presses a project tile, taps "Delete", and a half-finished animation is gone. There is no undo, no Trash, no 30-day recovery window. Procreate Dreams has a confirm-then-trash flow (`docs/05-research-ipad-ux.md` flagged the gap implicitly).
- **Root cause:** `clearSaved()` in `src/data/Persistence.js:83-91` already does a hard delete on localStorage keys. Carrying that pattern into the multi-project picker means delete = irreversible.
- **Citations:**
  - https://developer.mozilla.org/en-US/docs/Web/API/StorageManager/persist
  - https://webkit.org/blog/14403/updates-to-storage-policy/
- **Mitigation:** Implement a **`deletedAt` soft-delete column** in the IDB schema. Tiles stay restorable from a "Recently deleted" sheet for 30 days; a background sweep purges anything older. Quota implication: budget the same 60% of iOS Safari's 80% disk allotment ([WebKit Storage Policy](https://webkit.org/blog/14403/updates-to-storage-policy/)) and **show used / available with `navigator.storage.estimate()`** in the picker footer.
- **Affected files / areas:** new `src/data/ProjectStore.js`, picker UI, settings → "Recently deleted".

---

### P082 — Template / bundled-character file format isn't decided: same `.mmp.json` or a sidecar?

- **Severity:** High
- **Phase affected:** Phase 2 (template gallery is in the must-add list)
- **Symptom:** Templates bundled with the app contain **extra metadata** (suggested animations, suggested bone layout, retargeting hints, "this template's mouth bone is named `mouth`") that user-authored files don't have. If we reuse `.mmp.json` 1:1, the user's first `Save` strips that metadata; if we ship a separate `.mmp.template.json`, importing a template is a different code path than importing a saved project.
- **Root cause:** Today there's only one schema. The plan calls for "6–10 pre-rigged demo characters" (PLAN-v2.md §B.2) but doesn't specify their wire format.
- **Citations:**
  - https://lottie.github.io/lottie-spec/1.0.1/specs/schema/ (Lottie has a single schema with optional fields — same approach recommended)
  - https://www.dataexpert.io/blog/backward-compatibility-schema-evolution-guide
- **Mitigation:** Single schema, **optional `template` envelope**: `project.template = { recommendedAnimations: [...], recommendedBoneNames: {...}, retargetingHints: {...} }`. Importing a template clones it into a fresh project and **drops** the `template` block (so the user's edits start clean). Bundled templates ship as the *same* `.mmp.json` files served from `public/templates/` — no new MIME type.
- **Affected files / areas:** `src/data/schema.js`, new `src/data/templates/` directory, new `src/ui/TemplateGallery.js`.

---

### P083 — No retargeting story when the user's image doesn't match the template rig

- **Severity:** Medium
- **Phase affected:** Phase 2–3
- **Symptom:** User picks "Chibi girl" template, then imports their own dog-shaped PNG and hits "Magic Animate". The template's bone-name conventions don't fit; the auto-rig drops the template's recommendations on the floor; the user gets no warning that they've effectively started from scratch.
- **Root cause:** The redesign's "Magic Animate" path assumes either a template *or* user input, not "template-as-skeleton donor onto user image." Spine has a Skeleton Retargeting feature; DragonBones doesn't. We're closer to DragonBones today.
- **Citations:**
  - https://github.com/DragonBones/Tools (format-conversion approach)
  - https://www.saashub.com/compare-spine-vs-dragonbones
- **Mitigation:** **Phase 2:** don't promise retargeting. When the user imports their own image after picking a template, surface a one-time card: "Templates use their own art — Magic Animate will rebuild the rig from your image." Track demand; only build true retargeting in Phase 3 if requests pile up. If we do build it, the design should snap on **bone-name conventions** (`head`, `body`, `left_arm`…) emitted by the mirror-aware auto-rig (PLAN-v2.md Phase 2 row).
- **Affected files / areas:** `src/rig/AutoRig.js`, `src/ui/TemplateGallery.js`.

---

### P084 — Sticker library format unspecified (mini-rigs vs pre-cut atlas)

- **Severity:** Medium
- **Phase affected:** Phase 3 (effects layer, stickers — `docs/06-extra-ideas.md` #10)
- **Symptom:** When Phase 3 stickers ship, every approach has a different file shape: (a) mini-rig JSON per sticker → file count explodes; (b) one big atlas with named regions → can't reuse cuts; (c) CDN-hosted → offline breaks. Indecision blocks the feature.
- **Root cause:** No format proposed in the plan. The "bring your own stickers" line was *cut* (PLAN-v2.md "Newly cut by v2 brainstorm"), but built-in stickers remain in scope.
- **Citations:**
  - https://github.com/soimy/maxrects-packer
  - https://developers.google.com/speed/webp/gallery2
- **Mitigation:** Ship **one bundle file per category** (`stickers/sparkles.mmp.bundle.json`) containing a packed WebP atlas + a `regions[]` list + per-sticker `animationPreset` keys. Use `maxrects-packer` at build time. **Avoid CDN** to keep the app offline-first; bundle the popular stickers, allow future CDN add-ons in v3.
- **Affected files / areas:** `public/stickers/`, build script.

---

### P085 — `createImageBitmap` can't decode HEIC; iPhone users will hit it daily

- **Severity:** Blocker
- **Phase affected:** Phase 1 (any image-import surface is on the critical path)
- **Symptom:** iPad user AirDrops a photo from iPhone (HEIC by default) into MMP. `createImageBitmap(file)` rejects with `InvalidStateError`. The user gets a generic "Couldn't open image" toast and assumes the app is broken.
- **Root cause:** "Currently there are zero web browsers that support HEIC photos" in the decoder sense — even Safari only renders HEIC via the system codec for `<img>` and doesn't expose it to `createImageBitmap` reliably across versions ([Upside Lab: Handling HEIC on the web](https://upsidelab.io/blog/handling-heic-on-the-web), [caniuse HEIF](https://caniuse.com/heif)).
- **Citations:**
  - https://caniuse.com/heif
  - https://upsidelab.io/blog/handling-heic-on-the-web
  - https://github.com/alexcorvi/heic2any
- **Mitigation:** Detect `file.type === 'image/heic' || filename.endsWith('.heic'|'.heif')`. Lazy-load **`heic2any`** (≈ 1.5 MB gzip libheif WASM) only on demand, convert to PNG (preserving alpha — HEIC supports it, see P086), then proceed with the normal `createImageBitmap` path. **Cache the converted PNG** so the cost is paid once per image.
- **Affected files / areas:** `src/io/ImageImporter.js` (new), `src/gl/TextureManager.js` integration.

---

### P086 — HEIC alpha channel lost on conversion; transparency goes black

- **Severity:** Medium
- **Phase affected:** Phase 1–2
- **Symptom:** iPhone screenshots and Markup-exported PNGs are often re-saved as HEIC. When MMP runs them through `heic2any` with default options, alpha is collapsed to white or black, breaking the cut-out workflow that the whole app depends on.
- **Root cause:** HEIC supports alpha but **default `heic2any` configs export to JPEG**, which has no alpha channel. Devs must explicitly request `toType: 'image/png'`.
- **Citations:**
  - https://github.com/alexcorvi/heic2any
  - https://en.wikipedia.org/wiki/High_Efficiency_Image_File_Format
- **Mitigation:** Hard-code `heic2any({ toType: 'image/png' })`. Add a regression test fixture: an iPhone screenshot with transparency, asserting the post-conversion `ImageData` has at least one pixel with `alpha < 255`.
- **Affected files / areas:** `src/io/ImageImporter.js`.

---

### P087 — `createImageBitmap` image-format support matrix is shakier than it looks on iOS Safari

- **Severity:** High
- **Phase affected:** Phase 1
- **Symptom:** WebP atlases load on iPad but not on a still-supported iPhone 8 stuck on iOS 14 (WebP via `createImageBitmap` only landed in iOS 14.4). AVIF user files render in `<img>` on iOS 16+ but `createImageBitmap` may still fail in older minor releases.
- **Root cause:** caniuse: `createImageBitmap` shipped iOS 15; **WebP for `createImageBitmap`** support straggled until iOS 14.5; **AVIF**: iOS 16+ for still images only, no animation ([caniuse createImageBitmap](https://caniuse.com/createimagebitmap), [caniuse AVIF](https://caniuse.com/avif)).
- **Citations:**
  - https://caniuse.com/createimagebitmap
  - https://caniuse.com/avif
  - https://caniuse.com/webp
- **Mitigation:** Build a tiny **decode capability probe** at boot (try-decode 4-byte fixtures of webp / avif / heic; cache results in `sessionStorage`). For known-unsupported formats, fall through to `<img>` → canvas → `createImageBitmap(canvas)`. Document the matrix in the gesture cheat-sheet panel (`PLAN-v2.md` mentions this Settings panel).
- **Affected files / areas:** `src/io/ImageImporter.js`, new `src/io/decoderProbe.js`.

---

### P088 — GIF encoder choice: gif.js is the wrong default for a 30-fps full-canvas export

- **Severity:** High
- **Phase affected:** Phase 2 (GIF export is line-item #1 in PLAN-v2.md §C.1)
- **Symptom:** A 4-second animation at 30 fps × 1080×1080 takes 60–90 seconds to encode with `gif.js`, locking the main thread or filling all worker cores. Users tap Share, watch a spinner, sometimes navigate away → encode is wasted.
- **Root cause:** `gif.js` is high-level and slower; `gifenc` is "often more than twice as fast" per its author ([github.com/mattdesl/gifenc](https://github.com/mattdesl/gifenc)). For photo-realistic input `ffmpeg.wasm` produces smaller / better-dithered GIFs but adds a 31 MB WASM bundle ([Tarkarn FFmpeg.wasm guide](https://tarkarn.com/blog/ffmpeg-wasm-browser-guide)).
- **Citations:**
  - https://github.com/mattdesl/gifenc
  - https://tarkarn.com/blog/ffmpeg-wasm-browser-guide
  - https://fireship.io/lessons/wasm-video-to-gif/
- **Mitigation:** Ship **gifenc** as the Phase-2 default — flat-shaded rigged characters are exactly its sweet spot (no dithering needed). Reserve `ffmpeg.wasm` for an optional "High quality" toggle gated behind a separate route (it needs COOP/COEP headers, see P092). Cap output at 720×720 for the default share preset.
- **Affected files / areas:** new `src/export/GifEncoder.js`, share-sheet UI.

---

### P089 — WebM via MediaRecorder is not produced on iOS Safari at all

- **Severity:** Blocker
- **Phase affected:** Phase 2 (WebM is one of three promised formats)
- **Symptom:** "Safari does not write WebM" — `MediaRecorder.isTypeSupported('video/webm')` returns `false`. The export pipeline returns an MP4 (audio container `audio/mp4`) when WebM was requested; the user is confused why their file extension changed.
- **Root cause:** Documented WebKit behavior since `MediaRecorder` shipped: Safari writes only `audio/mp4` and `video/mp4` with AAC + H.264 ([WebKit MediaRecorder blog](https://webkit.org/blog/11353/mediarecorder-api/), [media-codings article](https://media-codings.com/articles/recording-cross-browser-compatible-media)).
- **Citations:**
  - https://webkit.org/blog/11353/mediarecorder-api/
  - https://caniuse.com/mediarecorder
  - https://media-codings.com/articles/recording-cross-browser-compatible-media
- **Mitigation:** **Drop WebM from the iPad-first UI.** Offer only GIF + MP4 in the share sheet on iOS; expose WebM on desktop Chrome/Firefox via runtime detection. Call `MediaRecorder.isTypeSupported()` for every codec string before showing the option. Resolves the "MP4 export problem" (P090) in the same stroke — Safari *gives* us MP4 for free.
- **Affected files / areas:** `src/export/VideoEncoder.js`.

---

### P090 — MP4 export from canvas: free on Safari, expensive everywhere else

- **Severity:** High
- **Phase affected:** Phase 2
- **Symptom:** Reversing the iOS Safari coin: Chrome on iPad (which is WebKit, so inherits the fix) and Safari give MP4 for free via MediaRecorder; Chrome / Firefox on macOS/Windows cannot — they produce WebM only. Cross-platform MP4 needs `ffmpeg.wasm` (31 MB) OR WebCodecs (limited).
- **Root cause:** MediaRecorder MP4 container support shipped to Chromium late, and codec coverage varies ([chromestatus 5163469011943424](https://chromestatus.com/feature/5163469011943424)). `ffmpeg.wasm` works but the bundle is large and needs COOP/COEP ([tarkarn](https://tarkarn.com/blog/ffmpeg-wasm-browser-guide)).
- **Citations:**
  - https://chromestatus.com/feature/5163469011943424
  - https://tarkarn.com/blog/ffmpeg-wasm-browser-guide
  - https://news.ycombinator.com/item?id=35336010
- **Mitigation:** **Phase 2:** ship native MediaRecorder MP4 on Safari only; on desktop browsers without native MP4, default to GIF and offer "Convert to MP4 (downloads 31 MB)" as an opt-in. **Don't auto-fetch ffmpeg.wasm** — that's a 31 MB drive-by surprise on a metered connection. Re-evaluate when WebCodecs full support spreads (Safari 26+ per caniuse).
- **Affected files / areas:** `src/export/VideoEncoder.js`.

---

### P091 — WebCodecs is the eventual answer but its iOS support is partial through 18.x

- **Severity:** Medium
- **Phase affected:** Phase 3 (defer)
- **Symptom:** Engineers eye `VideoEncoder` as the cleanest path to MP4 + frame-perfect timing, but ship it before Safari 26 and AudioEncoder is `undefined`, so audio tracks for the Phase-3 lipsync feature break silently on a chunk of installed iOS.
- **Root cause:** Safari 16.4 added **only the video classes** of WebCodecs; AudioDecoder / AudioEncoder / EncodedAudioChunk / ImageDecoder remained undefined until Safari 26 ([caniuse webcodecs](https://caniuse.com/webcodecs), [HN comment](https://news.ycombinator.com/item?id=35336010)).
- **Citations:**
  - https://caniuse.com/webcodecs
  - https://webcodecsfundamentals.org/datasets/codec-analysis-2026/
- **Mitigation:** Don't adopt WebCodecs for Phase 2 export at all. Build an internal `Encoder` interface; implement the MediaRecorder backend now and slot in a WebCodecs backend in Phase 3 once Safari 26 has > 90% of MMP's installed iOS base.
- **Affected files / areas:** `src/export/VideoEncoder.js` interface.

---

### P092 — `ffmpeg.wasm` needs SharedArrayBuffer + COOP/COEP headers, breaking iframe embeds

- **Severity:** High (if we adopt ffmpeg.wasm)
- **Phase affected:** Phase 2/3 (only if we accept the ffmpeg path)
- **Symptom:** We deploy MMP behind static hosting (GitHub Pages, Netlify default). `SharedArrayBuffer` is `undefined`; `ffmpeg.wasm` multi-thread build throws. Falling back to single-thread runs at ~1/4 speed.
- **Root cause:** Browsers require **cross-origin isolation** (`Cross-Origin-Opener-Policy: same-origin` + `Cross-Origin-Embedder-Policy: require-corp`) to expose SharedArrayBuffer. Many static hosts don't ship these headers, and adding them blocks third-party iframes (Twitter embeds, YouTube) entirely ([tarkarn](https://tarkarn.com/blog/ffmpeg-wasm-browser-guide)).
- **Citations:**
  - https://tarkarn.com/blog/ffmpeg-wasm-browser-guide
  - https://docs.wasmer.io/sdk/wasmer-js/explainers/troubleshooting
- **Mitigation:** Tie the ffmpeg path to a **dedicated subdomain or worker scope** (`export.mmp.app`) where COOP/COEP can be set without breaking the main app's embed surface. Detect SAB; fall back to single-thread and warn the user. Confirms P090's recommendation to not auto-fetch ffmpeg.
- **Affected files / areas:** hosting config, `src/export/VideoEncoder.js`.

---

### P093 — Canvas `captureStream` + MediaRecorder on iOS Safari has a documented "blank frame" bug

- **Severity:** High
- **Phase affected:** Phase 2 (video export pipeline)
- **Symptom:** First-take of any MP4 export from iPad Safari occasionally returns a blank video. Users hit Share, get a 4-second black clip, tap Share again — it works. Looks like flaky software.
- **Root cause:** WebKit bug 229611 — MediaRecorder with `canvas.captureStream()` produces blank video; the video track from `captureStream` doesn't always contain valid info on iOS Safari ([webkit bug 229611](https://bugs.webkit.org/show_bug.cgi?id=229611)). Stopping the recorder can also freeze the tab (bug 181663).
- **Citations:**
  - https://bugs.webkit.org/show_bug.cgi?id=229611
  - https://julien-decharentenay.medium.com/supporting-ios-safari-for-a-website-using-mediapipe-ml-models-canvas-mediastreams-and-webm-e3423514f7e6
- **Mitigation:** Before `mediaRecorder.start()`, draw at least one **non-empty frame** to the source canvas AND ensure the track has a valid `getSettings()` width/height. Wrap the encoder in a watchdog: if `MediaRecorder.ondataavailable` doesn't fire within 1.5 seconds of start, abort, re-create the stream, and retry once. Validate the resulting blob is > a sanity threshold (e.g., 10 KB for any non-trivial render) before showing the share sheet.
- **Affected files / areas:** `src/export/VideoEncoder.js`.

---

### P094 — Export filename: no sanitization; emoji + slash characters silently fail

- **Severity:** Medium
- **Phase affected:** Phase 2 (share sheet)
- **Symptom:** User names a project "Bunny / take 2 ✨"; the share-sheet save-to-Files dialog rejects the filename or strips it to "Bunny" and the rest is lost. Cross-tab race: two projects share the same atlas filename, the export uses the atlas name (`project.atlas.filename`), collisions occur silently.
- **Root cause:** `src/data/serializer.js:33` uses `project.atlas.filename.replace(/\.[^.]+$/, '') || 'project'` — no Unicode normalization, no length cap, no illegal-character stripping. iOS uses HFSX which accepts most Unicode but treats `/ : ; |` as path separators ([Quora: illegal iOS filename chars](https://www.quora.com/What-are-illegal-characters-in-filename-in-ios)).
- **Citations:**
  - https://pathvalidate.readthedocs.io/en/latest/pages/examples/sanitize.html
  - https://www.theutilityfactory.com/problem-files/fix-illegal-characters-in-filenames.htm
- **Mitigation:** Add a `sanitizeFilename(str)` utility: strip `\/:*?"<>|`, collapse whitespace, NFC-normalize Unicode, truncate to 64 chars, fall back to `Project-${shortId}`. Use `project.name` (P080) as the primary source — atlas filename is unreliable. Append `.mmp.json` only after sanitization, not before.
- **Affected files / areas:** `src/data/serializer.js`, new `src/utils/sanitizeFilename.js`.

---

### P095 — Custom `.mmp.json` extension is not a registered MIME type; import paths break on iPad Files

- **Severity:** Medium
- **Phase affected:** Phase 2
- **Symptom:** User taps `.mmp.json` in iPad Files; "Open in MMP" doesn't appear. Drag-and-drop into Safari falls back to displaying the JSON as text. iOS `<input type=file accept=".mmp.json,application/json">` may not filter to MMP files because **"iOS doesn't implement the `accept` attribute with filename extensions"** ([mdn/browser-compat-data #26043](https://github.com/mdn/browser-compat-data/issues/26043)).
- **Root cause:** Browser file pickers on iOS ignore extension hints in the `accept` attribute, and `.mmp.json` has no registered MIME type so the OS treats it as plain `application/json` at best, `application/octet-stream` at worst ([MDN: drag types](https://developer.mozilla.org/en-US/docs/Web/API/HTML_Drag_and_Drop_API/Recommended_drag_types)).
- **Citations:**
  - https://github.com/mdn/browser-compat-data/issues/26043
  - https://developer.mozilla.org/en-US/docs/Web/API/HTML_Drag_and_Drop_API/Recommended_drag_types
- **Mitigation:** Accept `.json` in the file picker, then **validate by content** (check for `version` field). Register the app as a **handler for `.mmp.json` via PWA manifest's `file_handlers`** so iOS Home-Screen installs gain a real Open-In affordance over time. Don't gate on extension matching anywhere in the import path.
- **Affected files / areas:** `manifest.json`, `src/data/deserializer.js`, file-picker UI.

---

### P096 — Drag-and-drop import from Files works only when MMP is in the foreground tab

- **Severity:** Medium
- **Phase affected:** Phase 2
- **Symptom:** iPadOS 15+ supports drag-and-drop into Safari (and PWAs); iPadOS 16+ is stable. But the user drags an `.mmp.json` from Files into a *background* Safari tab → nothing happens, no error. The user blames MMP.
- **Root cause:** Foreground-tab limitation is inherent to iPadOS drag-and-drop targeting. Compound issue with the MIME problem (P095): even when the drop hits, the file's `type` may be empty.
- **Citations:**
  - https://forums.macrumors.com/threads/uploading-non-picture-files-with-safari-in-ios.2031002/
  - https://discussions.apple.com/thread/251373152
- **Mitigation:** Mention in onboarding: "Drag from Files into MMP when MMP is the active tab." Also add a "Tap to import" affordance prominently on the picker's empty state — drag-and-drop is a power-user shortcut, the fallback is the primary path.
- **Affected files / areas:** `src/ui/ProjectPicker.js`, onboarding coach marks.

---

### P097 — Atlas storage is per-project, duplicated; users with 10 wave variants of one character ship 10× the bytes

- **Severity:** Medium
- **Phase affected:** Phase 2 onward
- **Symptom:** Power user makes 10 projects from the same character (different animations). Each project bundles its own copy of the 800 KB atlas → 8 MB instead of ~1 MB.
- **Root cause:** Today the schema embeds `atlas` inline (per `src/data/serializer.js:22-26` — `_atlasDataUrl: atlasDataUrl`). No content-addressed store.
- **Citations:**
  - https://rxdb.info/articles/indexeddb-max-storage-limit.html
  - https://developers.google.com/speed/webp/docs/webp_lossless_alpha_study
- **Mitigation:** In IndexedDB, store atlases in a **separate `atlases` object store keyed by SHA-256 of the bytes**; projects reference `atlasHash`. Reference-counted: when no project references an atlas, GC it during idle. On `.mmp.json` export, **inline the atlas anyway** so the file is self-contained — dedupe is an on-device optimisation, not a wire-format one.
- **Affected files / areas:** new `src/data/AtlasStore.js`, `src/data/IndexedDBAdapter.js`.

---

### P098 — Project snapshots / version history would blow past the 500 MB IDB ceiling

- **Severity:** Medium
- **Phase affected:** Phase 3 (if we ship version history)
- **Symptom:** A "snapshot per save" feature linearly grows storage. A user editing for an hour with auto-save every 30 s = 120 snapshots × 100 KB project + 800 KB atlas = ~110 MB per session. The iOS Safari IndexedDB ceiling is 500 MB ([RxDB on IDB limits](https://rxdb.info/articles/indexeddb-max-storage-limit.html)).
- **Root cause:** Project JSON does not natively diff; snapshotting must store the whole JSON each time unless we adopt a structural-diff format.
- **Citations:**
  - https://rxdb.info/articles/indexeddb-max-storage-limit.html
  - https://webkit.org/blog/14403/updates-to-storage-policy/
- **Mitigation:** Snapshots store **only the project JSON delta** (regions / bones / animations), reusing the content-addressed atlas (P097). Cap to last 50 snapshots per project; older snapshots get squashed into a rolling weekly checkpoint. Move quota-watch into the same status-bar widget P081 introduces.
- **Affected files / areas:** new `src/data/SnapshotStore.js`.

---

### P099 — Cross-tab edits clobber each other silently

- **Severity:** High
- **Phase affected:** Phase 2 onward
- **Symptom:** User has the same project open in two iPad Safari tabs. Tab A drags a bone; tab B (which still has the old state in memory) auto-saves 600 ms later, overwriting tab A's change. The user sees the bone snap back; nothing in the UI explains why.
- **Root cause:** `Persistence.js` debounce + last-write-wins; no leader-election or version-check before write. Multiple-tab IndexedDB writes need a coordination primitive ([dev.to: BroadcastChannel for cross-tab](https://dev.to/devesh_rajawat_485b22b333/the-hidden-power-of-broadcastchannel-api-real-time-cross-tab-communication-59pg)).
- **Citations:**
  - https://dev.to/devesh_rajawat_485b22b333/the-hidden-power-of-broadcastchannel-api-real-time-cross-tab-communication-59pg
  - https://medium.com/@devanshagarwal2020/building-a-robust-data-sharing-system-in-angular-with-indexeddb-and-broadcastchannel-api-b0686a2c05bd
- **Mitigation:** Pick a **BroadcastChannel-based leader election**: the first tab to open a project becomes the writer; subsequent tabs open in **read-only mode** with a yellow banner "This project is open in another tab — switch to it to edit." Cheaper than CRDT; sufficient for solo-user multi-tab. Also handles the `onblocked` migration case (P079).
- **Affected files / areas:** new `src/data/TabLeader.js`, `src/data/Persistence.js`.

---

### P100 — Audio import + lipsync output format isn't decided; Phase-3 ships with no backward-compat story

- **Severity:** Medium
- **Phase affected:** Phase 3 (`docs/06-extra-ideas.md` #8: audio import + lipsync)
- **Symptom:** Phase 3 lipsync ships writing `viseme` keyframes to a virtual "mouth" parameter. Old projects don't have such a parameter; players running Phase-2 builds open the project and see nothing in the timeline — or worse, crash on an unrecognized track type.
- **Root cause:** No track-type discrimination in the schema (`keyframes` are typed only by `easing`); audio formats aren't specified at all. Web Audio's `decodeAudioData` accepts MP3/AAC/M4A/WAV but only with the full file in memory ([AudioCipher: Web Audio API decoding](https://audiocipher.app/blog/decode-audio-browser-web-audio-api)). Viseme sets diverge: Oculus uses 15, Microsoft Azure uses 22 ([wawa-lipsync](https://wawasensei.dev/tuto/real-time-lipsync-web)).
- **Citations:**
  - https://audiocipher.app/blog/decode-audio-browser-web-audio-api
  - https://wawasensei.dev/tuto/real-time-lipsync-web
  - https://github.com/met4citizen/HeadTTS
- **Mitigation:** Schema decision in Phase 2 even though feature is Phase 3: declare a `track.type ∈ {'bone', 'mouth', 'audio'}` enum (default `'bone'` so v2 projects don't break). Lipsync writes keyframes on a **single `mouth` bone using the 15-viseme Oculus set** (smaller, well documented). Audio import: accept MP3 + M4A + WAV; reject if > 10 MB (matches OPFS file ceiling on iOS, see search results); resample to the AudioContext's native rate (44.1 or 48 kHz). Players that don't know the `mouth` track type **render the bone with its base transform** — no crash, just no animation, which is the documented graceful-degrade pattern.
- **Affected files / areas:** `src/data/schema.js`, new `src/audio/AudioImporter.js`, new `src/rig/Visemes.js`.

---

## 4. Summary table (25 problems, sorted by severity)

| ID | Title | Severity | Phase | 1-line mitigation |
|---|---|---|---|---|
| P076 | `project.version` never checked on load | Blocker | 2 | Adopt SchemaVer + read-gate by major version |
| P077 | No `groups` migration path | Blocker | 2 | Additive minor bump; synthesise empty `groups[]` on load |
| P078 | localStorage → IDB single-slot loss | Blocker | 2 | Eager one-time migrator before picker mount |
| P085 | HEIC unreadable by `createImageBitmap` | Blocker | 1 | Lazy-load `heic2any` on demand |
| P089 | iOS Safari can't write WebM | Blocker | 2 | Drop WebM from iPad UI; offer GIF + MP4 only |
| P079 | `onupgradeneeded` no rollback | High | 2+ | Copy-not-mutate; new stores per version |
| P080 | Picker name-conflict / Untitled | High | 2 | Add UUID + name + autoincrement "Untitled n" |
| P081 | Delete is irreversible | High | 2 | Soft-delete with 30-day Recently-Deleted |
| P082 | Template format not decided | High | 2 | Single schema with optional `template` envelope |
| P087 | `createImageBitmap` format matrix | High | 1 | Boot-time decode probe; `<img>` fallback |
| P088 | gif.js too slow for default | High | 2 | Default to **gifenc**; reserve ffmpeg.wasm for "HQ" |
| P090 | MP4 cross-platform encode | High | 2 | Safari-native MP4; opt-in ffmpeg.wasm elsewhere |
| P092 | ffmpeg.wasm needs COOP/COEP | High | 2/3 | Isolate to a worker subdomain |
| P093 | `captureStream` blank-frame bug | High | 2 | Pre-frame + watchdog + retry |
| P099 | Cross-tab clobber | High | 2+ | BroadcastChannel leader election; read-only follower |
| P083 | No template retargeting | Medium | 2-3 | Defer; warn user that templates use their own art |
| P084 | Sticker format undecided | Medium | 3 | One bundle JSON + WebP atlas per category |
| P086 | HEIC alpha lost on convert | Medium | 1-2 | Force `heic2any` `toType: 'image/png'` |
| P091 | WebCodecs partial on iOS | Medium | 3 | Don't adopt for Phase 2; pluggable encoder interface |
| P094 | Filename sanitisation | Medium | 2 | NFC + illegal-char strip + 64-char cap |
| P095 | `.mmp.json` MIME unknown | Medium | 2 | Accept `.json`, validate by content; `file_handlers` |
| P096 | Drag-and-drop only foreground | Medium | 2 | Document; "Tap to import" as primary |
| P097 | Atlas duplication per project | Medium | 2+ | Content-addressed atlas store with refcount GC |
| P098 | Snapshot growth | Medium | 3 | Delta-only snapshots; rolling weekly squash |
| P100 | Lipsync output format | Medium | 3 | Tracks gain `type` enum now; 15-viseme Oculus set |

**Count by severity:** Blocker 5 / High 10 / Medium 10 / Low 0.

---

## 5. Encoder selection matrix

Phase-2 export ships **three formats: GIF, MP4, PNG-sequence**. Lottie and WebM are explicitly *not* ship-time options.

| Format | Library | File size (rel.) | Encode time (rel.) | iOS Safari support | Alpha support | Recommended? |
|---|---|---|---|---|---|---|
| **GIF** | **`gifenc`** | 1.0× (256-color baseline) | **1.0× (fastest pure-JS)** | Universal (we encode bytes ourselves) | Binary only (1-bit) | **✅ Phase 2 default** |
| GIF | `gif.js` | 1.05× | ~2.2× (slower) | Universal | Binary only | ❌ Slower than gifenc, no quality win |
| GIF | `ffmpeg.wasm -f gif` | 0.7× (better dithering) | 1.5× (with SAB) — 6× (without) | Needs COOP/COEP | Binary only | ❌ Defer to optional "HQ" route (P088, P092) |
| **MP4** | **`MediaRecorder` (native)** | 0.4× (H.264/AAC, very small) | **0.0× (real-time)** | **iOS 14.5+** native | No (yuv420p) | **✅ Phase 2 Safari path** |
| MP4 | `ffmpeg.wasm` | 0.45× | 1.5× (with SAB) | Needs COOP/COEP, single-thread fallback slow | No | ◐ Desktop fallback only |
| MP4 | `WebCodecs` (`VideoEncoder`) | 0.4× | **Best (hardware)** | iOS 16.4+ partial; Safari 26 full | No | ❌ Phase 3 only (P091) |
| WebM | `MediaRecorder` | 0.4× | Real-time | **❌ Not on iOS Safari** | VP8/VP9 yes (limited) | ❌ Drop from iPad UI (P089) |
| Lottie | hand-rolled | 0.05× (vector!) | 0.5× | Universal (renderer ships in JS) | Yes | ❌ Phase 3 stretch (P-Lottie below) |
| PNG sequence | `canvas.toBlob` per frame, zipped | 5–10× larger | 1.5× | Universal | ✅ Full | ◐ Phase 2 power-user route |
| Sprite-sheet | `maxrects-packer` + canvas | 3× larger than MP4 | 0.7× | Universal | ✅ Full | ◐ Phase 2 game-dev users |

**Phase-2 ship list (final):**
1. **GIF** via `gifenc` — fastest, smallest dependency, best for flat-shaded rigged characters.
2. **MP4** via `MediaRecorder` on Safari; on non-Safari browsers, fall back to GIF (or offer opt-in ffmpeg.wasm).
3. **PNG sequence (zipped)** — power-user route, universal, supports alpha; uses `jszip` (≈30 KB gzip).

**Lottie:** Investigated, **not shipped in Phase 2**. Lottie's data model is built around After Effects's layer/transform/path semantics — there is no direct concept of a bone chain with inverse kinematics. Mapping LBS (linear blend skinning) onto Lottie would require pre-baking the deformed mesh into per-frame bezier paths, losing the LBS efficiency win. Synfig's own bone-to-Lottie export "is not implemented" ([Synfig docs: Lottie export](https://synfig.readthedocs.io/en/latest/export/export_for_web_lottie.html)) — confirming this is hard. Tag as **stretch goal for Phase 3** with a per-frame bake to Lottie shape layers (think "vector PNG-sequence in Lottie clothing").

---

## 6. Schema migration plan

The project format evolves in three known steps, with version held in `project.version` as a **SchemaVer** triple `MODEL-REVISION-ADDITION` (avoids confusion with code semver).

| Version | Major change | Migration from prior | App-version that introduces it |
|---|---|---|---|
| **1-0-0** | Today's schema: atlas + regions + bones + animations | n/a | Current build |
| **1-0-1** | Adds `project.id`, `project.name`, `project.createdAt`, `project.lastEditedAt`, `project.thumbnailDataUrl` | Auto-populate on first load; generate UUIDv4 for `id`; `name` defaults to atlas filename | Phase 2 picker work (P080) |
| **1-1-0** | Adds `project.groups[]`, `region.groupId`, `bone.groupId` (all optional) | Synthesize `groups: []`; set `groupId: null` everywhere; on first save, re-emit at v1-1-0 | Phase 2 groups (P077) |
| **2-0-0** | Tracks gain `type: 'bone' \| 'mouth' \| 'audio'`; project gains `audioClips[]` | Existing tracks get `type: 'bone'`; project gains empty `audioClips: []` | Phase 3 audio + lipsync (P100) |

**Read-gate logic** (planning-level pseudocode, not a code change to make now):

- `version.model > app.supportedModel` → reject load, ask user to update.
- `version.model === app.supportedModel`, lower revision/addition → run migrators in series, re-emit at app's highest minor.
- `version.model < app.supportedModel` → run **major-version migrator**; clearly tag the result with both `version` and `_migratedFrom` for forensics.

**Write rule:** always serialize at the highest version this build knows, even if the project was loaded at an older one. This makes the upgrade sticky and avoids "weird half-migrated" states.

---

## 7. Citations index

### Browser compatibility tables
- caniuse — createImageBitmap: https://caniuse.com/createimagebitmap
- caniuse — MediaRecorder: https://caniuse.com/mediarecorder
- caniuse — WebCodecs: https://caniuse.com/webcodecs
- caniuse — HEIF/HEIC: https://caniuse.com/heif
- caniuse — AVIF: https://caniuse.com/avif
- caniuse — WebP: https://caniuse.com/webp
- caniuse — Web Share: https://caniuse.com/web-share
- WebCodecs Fundamentals 2026 codec analysis: https://webcodecsfundamentals.org/datasets/codec-analysis-2026/

### Encoders & libraries
- gifenc: https://github.com/mattdesl/gifenc
- gif.js / encoder comparison: https://npm-compare.com/gif.js,gifencoder,gifsicle,gifuct-js,omggif
- ffmpeg.wasm guide (Tarkarn): https://tarkarn.com/blog/ffmpeg-wasm-browser-guide
- Fireship FFmpeg.wasm tutorial: https://fireship.io/lessons/wasm-video-to-gif/
- heic2any: https://github.com/alexcorvi/heic2any
- libheif-js: https://www.npmjs.com/package/libheif-js
- Upside Lab — Handling HEIC on the web: https://upsidelab.io/blog/handling-heic-on-the-web
- maxrects-packer: https://github.com/soimy/maxrects-packer

### Storage & persistence
- WebKit — Updates to Storage Policy: https://webkit.org/blog/14403/updates-to-storage-policy/
- WebKit — File System API / OPFS: https://webkit.org/blog/12257/the-file-system-access-api-with-origin-private-file-system/
- MDN — Origin private file system: https://developer.mozilla.org/en-US/docs/Web/API/File_System_API/Origin_private_file_system
- MDN — Storage quotas and eviction: https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria
- MDN — IDBOpenDBRequest upgradeneeded: https://developer.mozilla.org/en-US/docs/Web/API/IDBOpenDBRequest/upgradeneeded_event
- RxDB — IndexedDB max storage limit: https://rxdb.info/articles/indexeddb-max-storage-limit.html
- xon5 — Replacing LocalStorage with IndexedDB: https://xon5.medium.com/replacing-localstorage-with-indexeddb-2e11a759ff0c
- openstreetmap/iD migration discussion: https://github.com/openstreetmap/iD/issues/11160
- MagicBell — PWA iOS limitations 2026: https://www.magicbell.com/blog/pwa-ios-limitations-safari-support-complete-guide
- Search Engine Land — Safari 7-day cap: https://searchengineland.com/what-safaris-7-day-cap-on-script-writeable-storage-means-for-pwa-developers-332519

### MediaRecorder / video
- WebKit MediaRecorder API blog: https://webkit.org/blog/11353/mediarecorder-api/
- Media-codings — cross-browser recording: https://media-codings.com/articles/recording-cross-browser-compatible-media
- Chrome Status — MP4 container support: https://chromestatus.com/feature/5163469011943424
- WebKit bug 229611 — captureStream blank video: https://bugs.webkit.org/show_bug.cgi?id=229611
- WebKit bug 195325 — canvas memory limit: https://bugs.webkit.org/show_bug.cgi?id=195325
- Julien de Charentenay — iOS Safari MediaPipe + canvas + webm: https://julien-decharentenay.medium.com/supporting-ios-safari-for-a-website-using-mediapipe-ml-models-canvas-mediastreams-and-webm-e3423514f7e6

### Schema versioning
- SemVer: https://semver.org/
- Snowplow SchemaVer: https://snowplow.io/blog/introducing-schemaver-for-semantic-versioning-of-schemas
- Francesc Campoy — Serialization Versioning: https://medium.com/@francesc/serialization-versioning-the-semantic-versioning-for-databases-eea5aece0355
- DataExpert — Backward compatibility in schema evolution: https://www.dataexpert.io/blog/backward-compatibility-schema-evolution-guide

### Lottie / interchange
- Lottie spec: https://lottie.github.io/lottie-spec/1.0.1/specs/schema/
- LottieFiles docs: https://lottiefiles.github.io/lottie-docs/schema/
- Synfig — Lottie export limitations: https://synfig.readthedocs.io/en/latest/export/export_for_web_lottie.html
- DragonBones / Spine / Live2D comparison: https://www.saashub.com/compare-spine-vs-dragonbones
- DragonBones Tools: https://github.com/DragonBones/Tools

### Audio / lipsync
- Audiocipher — Web Audio API decoding: https://audiocipher.app/blog/decode-audio-browser-web-audio-api
- Wawa-Lipsync tutorial: https://wawasensei.dev/tuto/real-time-lipsync-web
- HeadTTS / Talking Head: https://github.com/met4citizen/HeadTTS
- Azure neural TTS visemes: https://techcommunity.microsoft.com/blog/azure-ai-foundry-blog/azure-neural-text-to-speech-extended-to-support-lip-sync-with-viseme/2356748

### Sharing / file system
- W3C Web Share spec: https://w3c.github.io/web-share/
- MDN — Navigator canShare: https://developer.mozilla.org/en-US/docs/Web/API/Navigator/canShare
- MDN — data: URLs: https://developer.mozilla.org/en-US/docs/Web/URI/Reference/Schemes/data
- MDN — Drag recommended types: https://developer.mozilla.org/en-US/docs/Web/API/HTML_Drag_and_Drop_API/Recommended_drag_types
- mdn/browser-compat-data #26043 — iOS accept attr: https://github.com/mdn/browser-compat-data/issues/26043
- pathvalidate sanitization examples: https://pathvalidate.readthedocs.io/en/latest/pages/examples/sanitize.html

### Cross-tab coordination
- BroadcastChannel cross-tab dev.to: https://dev.to/devesh_rajawat_485b22b333/the-hidden-power-of-broadcastchannel-api-real-time-cross-tab-communication-59pg
- Devansh Agarwal — IndexedDB + BroadcastChannel: https://medium.com/@devanshagarwal2020/building-a-robust-data-sharing-system-in-angular-with-indexeddb-and-broadcastchannel-api-b0686a2c05bd
- Handling IndexedDB upgrade version conflict: https://dev.to/ivandotv/handling-indexeddb-upgrade-version-conflict-368a

### Privacy / compliance
- iOS Privacy Manifest 3rd-party SDK: https://help.consentmanager.net/books/cmp/page/ios-3-apple-privacy-manifest
- SecurePrivacy — GDPR mobile apps 2026: https://secureprivacy.ai/blog/gdpr-compliance-mobile-apps
- TrustArc — Privacy enforcement 2026: https://trustarc.com/resource/privacy-enforcement-surging-2026/

### Image formats / compression
- WebP vs PNG transparency: https://cleverutils.com/webp-to-png/webp-vs-png
- WebP lossless alpha study: https://developers.google.com/speed/webp/docs/webp_lossless_alpha_study
- High Efficiency Image File Format (Wikipedia): https://en.wikipedia.org/wiki/High_Efficiency_Image_File_Format

### Service workers
- Workbox caching strategies overview: https://developer.chrome.com/docs/workbox/caching-strategies-overview
- MagicBell — offline-first PWA caching: https://www.magicbell.com/blog/offline-first-pwas-service-worker-caching-strategies

### Content moderation
- Eden AI — Best image moderation APIs 2026: https://www.edenai.co/post/best-image-moderation-apis
- Eden AI — Top explicit-content detection APIs 2026: https://www.edenai.co/post/top-10-explicit-content-detection-apis
- BuildMVPFast — UGC moderation 2026: https://www.buildmvpfast.com/blog/ai-content-moderation-ugc-ai-powered-apps-2026
