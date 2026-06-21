# MMP Implementation Risks — P001 to P099

> 99 problems catalogued across 4 sub-documents. Every problem cites at least one URL. This is the pre-implementation risk register for [`PLAN-v2.md`](./PLAN-v2.md).
>
> **Read order:** start here for the heat-map and Phase-by-Phase view; drill into the sub-doc by problem ID range when you need the actual citations and mitigations.

## Document index

| File | Range | Domain | Lines |
|---|---|---|---|
| [`07a-risks-platform.md`](./07a-risks-platform.md) | **P001–P025** | iOS Safari, WebGL2, Pointer Events, Apple Pencil, soft keyboard, ProMotion, PWA, audio policies | 480 |
| [`07b-risks-engine.md`](./07b-risks-engine.md) | **P026–P050** | Magic Cut accuracy, LBS artifacts, mesh density, IK limits, easings, REC decimation, FP precision | 619 |
| [`07c-risks-ux.md`](./07c-risks-ux.md) | **P051–P075** | Long-press collisions, multi-touch ambiguity, bottom sheet + keyboard, coach mark fatigue, color-blind, VoiceOver | 726 |
| [`07d-risks-data.md`](./07d-risks-data.md) | **P076–P099** | Schema migration for groups, IndexedDB versioning, MP4/GIF/PNG-seq encoders, HEIC, Lottie feasibility, iCloud | 562 |

---

## 1. Severity heat-map

Aggregated across all 99 problems (P076–P099 = 24 entries; the data doc came in at 24 problems instead of 25):

```
Blocker  ████████████████░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░  14
High     ████████████████████████████████████░░░░░░░░░░░░░░  35
Medium   ████████████████████████████████████████████░░░░░░  43
Low      ███████░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░   7
```

The 14 Blockers cluster heavily in **Platform (4)** and **Data (5)**. These two categories together represent the foundation MMP literally cannot ship on iPad without resolving — encoder choices, storage, touch plumbing.

The **35 Highs** are dominated by **Engine (9)** and **Data (10)** — most of them about *output quality*, not about whether the app runs.

---

## 2. Six PLAN-v2 changes forced by the research

The research surfaced six findings sharp enough that they require *immediate* edits to PLAN-v2 before any implementation begins. None of these were obvious from the original planning docs:

| # | Finding | Source | Plan delta |
|---|---|---|---|
| 1 | **`MediaRecorder` on iOS Safari writes MP4 only, not WebM** — Safari has shipped native MP4 since iOS 14.5 | P082 (data) + P022 (platform) | Reorder Phase 2 export priority to **MP4 → GIF → PNG-seq**. Drop WebM from iPad UI entirely. Reserve `ffmpeg.wasm` (31 MB) as opt-in desktop-only fallback |
| 2 | **ProMotion 120 Hz RAF is OFF by default in Safari** even on iPad Pro, but Pencil `pointermove` arrives at 240 Hz | P019 (platform) | REC mode must be **sample-driven, not RAF-driven** — record on every `pointermove`, decimate on commit |
| 3 | **`createImageBitmap` memory leak in Safari** was unfixed for 3 years (WebKit #229825). `.close()` is largely a no-op on iPadOS ≤ 17 minors | P003 (platform) | Magic Cut alpha-cut path must reuse a single offscreen canvas, not allocate per-region bitmaps. Add a memory ceiling guard |
| 4 | **`magicCut()` cannot find parts in JPEGs / flattened PNGs** — including the user's own `test-character.png` | P026 (engine) | Magic Animate flow needs a **chroma-key fallback** (cluster dominant background → mask) AND an explicit "no transparency detected — pick a template or draw polygons" path |
| 5 | **`SkinHelper.setWeight()` drops the OLDEST influence when capped at 4**, not the smallest (`src/core/Skin.js:24`) | P032 (engine) | Pre-Phase-2 bug fix: change to `Array.sort()` by weight + drop smallest. Until fixed, smart auto-bind has nondeterministic results when 5+ bones cluster |
| 6 | **WebCodecs ships only video classes on Safari 16.4–25.x.** `AudioEncoder` / `AudioDecoder` were `undefined` until Safari 26 | P095 (data) | Phase 3 lipsync must use `AudioContext` + `MediaRecorder` (audio track), not WebCodecs. Document this in any lipsync ADR |

---

## 3. Pre-Phase-1 blockers (must be resolved BEFORE coding starts)

The 14 Blockers, ordered by what they prevent:

| ID | Title | Domain | Forces |
|---|---|---|---|
| P001 | WebGL context lost on backgrounding (no listeners) | Platform | Add `webglcontextlost` + restore path in `gl/context.js` before anything else; every other Phase 1 item is exposed to this |
| P002 | `localStorage` 5 MB quota — atlas as data-URL exceeds it | Platform | Migrate to IndexedDB in Phase 1, not Phase 2 |
| P003 | `createImageBitmap` memory leak invisible to GC | Platform | Single-canvas reuse pattern for Magic Cut + atlas |
| P005 | `user-scalable=no` ignored without `touch-action: none` on canvases | Platform | Apply `touch-action: none` before pinch zoom code lands |
| P010 | `pointercancel` not handled in `PolyDrawTool` / `BoneTool` / `VertexEditTool` | Platform | Add cancel handler in every drag tool — orientation flip mid-stroke currently corrupts state |
| P026 | `magicCut()` fails on no-alpha sources | Engine | Add chroma-key fallback + "no transparency" UX path |
| P052 | Two-finger-tap undo collides with pinch-start | UX | Release-window classifier required; undo gesture must lose if the two pointers spread |
| P053 | Three-finger-tap redo collides with iOS Cut/Copy/Paste menu | UX | Demote the gesture; surface a visible Redo button |
| P063 | Magic Animate finds 0 parts on a JPG and silently fails | UX | Empty-state result screen ("no parts found — try a template / pick from these / draw polygons") |
| P075 | VoiceOver cannot read the canvas | UX | Mirror DOM nodes per region/bone for screen-reader access; current canvas is a black hole |
| P076 | Project schema migration when adding `groups` | Data | Add `project.version` field with explicit migration on load (currently unchecked) |
| P082 | WebM unwritable on iOS Safari | Data | (see PLAN-v2 delta #1) |
| P087 | `<input type=file accept=".mmp.json">` extension filter ignored on iOS | Data | Content-sniff validation in `deserializer.js` is the only reliable gate |
| P095 | WebCodecs audio classes missing on Safari < 26 | Data | Lipsync ADR must mandate `AudioContext`/`MediaRecorder` instead |

**Tactical note:** P001 + P002 + P003 form a memory/GPU-foundation trio. If they go in one PR before Pointer Events touch any drag tool, the rest of Phase 1 lands on stable ground.

---

## 4. Cross-cutting themes (patterns that span multiple domains)

Seven patterns recur across the four sub-docs. Treat each as an architectural commitment:

### A. Single source of truth for the canvas-input contract

Six platform-level findings (P004 Pointer Events, P010 pointercancel, P011 multi-touch ordering, P015 system-gesture conflicts, P018 Apple Pencil double-tap, P019 ProMotion sampling) all touch the same code: `MouseHandler` and `ComposeViewport`. Plan v2 already has this scheduled for Phase 1, but the *contract* needs to be defined first:

- Pointer-id-keyed gesture state machine
- Sample log per pointer (not RAF)
- `pointercancel` → rollback, never commit
- All system-gesture conflicts handled via single `touch-action`/event policy table

### B. iOS file pipeline is read-only without `MediaRecorder` + `MP4`

Drop WebM. Drop FFmpeg from the iPad target. The Phase 2 export pipeline is **MediaRecorder → MP4 → native share sheet**, with **gifenc → GIF** for situations where MP4 is rejected, and **jszip → PNG sequence** for power users. WebM and FFmpeg become desktop-only luxuries. This simplifies the dependency tree significantly.

### C. "Magic" only works when we have a non-magic fallback

`magicCut()`, Auto-Rig, and Magic Animate are the front door. But P026 (no-alpha images), P028 (overlapping parts), P037 (non-humanoid characters), P063 (silent failure UX), P064 (cold-start void) all point at the same gap: **Magic operations need a visible fallback path** for every failure mode. The cheapest and best fallback is the **Template Gallery** (PLAN-v2 §B #2). Build the gallery first, then the magic functions can safely fail back to "pick a template instead".

### D. Animation correctness is undermined by latent engine bugs

P032 (wrong skin-weight eviction), P040 (`lerpAngle` shortest-arc forces multi-turn loss), P033 (LBS volume loss), P037 (humanoid assumption), P049 (recipe collisions overwrite previous tracks) — five issues that look minor individually but compound. Implementation should treat these as a **single pre-Phase-2 bug-fix pass** rather than incidental cleanup.

### E. Gesture vocabulary must be conservative on iPad

P051 (long-press misfire), P052 (2-finger undo vs pinch), P053 (3-finger redo vs iOS menu), P056 (pinch zoom vs pinch-rotate part), P062 (sheet drag vs content drag) — touch gesture conflicts are denser than expected. Cut the gesture vocabulary to the minimum that works:

| Gesture | Use | Disambiguation |
|---|---|---|
| Single-tap | Select | Always available |
| Drag | Manipulate / draw | If `touch-action: none` and pointer count is 1 |
| Long-press (550 ms, ≤ 8 px move) | QuickMenu / context | Tight gate; pre-commit pulse at 300 ms |
| Two-finger drag | Canvas pan + pinch zoom | The two pointers together control both |
| Two-finger TAP | Undo (with release-window classifier) | If both pointers release in < 200 ms AND distance < 16 px |

Drop three-finger redo. Replace with a visible Redo button (P053).

### F. Storage migration is a real engineering task, not a flag flip

P002, P076, P077, P078, P081, P088 (six findings) all touch storage. Migrating off `localStorage` to IndexedDB happens once and must be done atomically:

1. Detect legacy save in `localStorage`.
2. Read it, parse, re-write to IndexedDB under a versioned schema (`project.version = 2`).
3. Delete legacy localStorage entries (only after successful IDB write).
4. Add `groups: []` field with empty array (backward-compat for pre-groups projects).
5. Maintain a single `currentProjectId` cursor in IDB so the auto-restore path doesn't break.

### G. Accessibility cannot be a Phase 3 add-on

P075 (VoiceOver), P069 (color-blind chains), P073 (reduced motion), P074 (left-handed) — four accessibility findings, all in UX. PLAN-v2 already lists three of them in Phase 3, but the canvas-VoiceOver mirror (P075) is structural — it changes the DOM. Push it to Phase 1 as part of the touch refactor.

---

## 5. Per-phase risk distribution

How many of the 99 problems threaten each Phase:

| Phase | Touched by | Of which Blockers |
|---|---|---|
| **Phase 1** (touch foundation) | ~38 problems | 11 |
| **Phase 2** (groups, magic, export, recipes) | ~46 problems | 11 |
| **Phase 3** (lipsync, audio, multi-char, cloud) | ~28 problems | 5 |
| **All phases** (cross-cutting) | ~17 problems | 4 |

(Numbers approximate; many problems affect more than one phase.)

Phase 1 has the most absolute risk because it's where the touch + memory + WebGL foundation rebuild happens — but it's also the most studied. Phase 2 has more Blockers concentrated in a single phase (Magic Animate + export + groups), so it's where engineering attention will need to peak.

---

## 6. The 10 most lethal problems

Aggregating Severity × number of dependent features × cross-cutting reach:

| Rank | ID | Title | Why it ranks so high |
|---|---|---|---|
| 1 | **P002** | `localStorage` quota already broken | The current build silently disables auto-save on overflow — already losing user work |
| 2 | **P026** | Magic Cut fails on no-alpha images | The user's own test image won't work; demolishes the Phase 2 front door |
| 3 | **P001** | WebGL context loss not handled | Every app-switch by every user will hit this; no listener exists |
| 4 | **P063** | Magic Animate silent-failure UX | Compounds P026 — even if cut succeeds we have no failure visibility |
| 5 | **P082** | WebM unwritable on iOS Safari | Forces the entire Phase 2 export priority order |
| 6 | **P095** | WebCodecs audio missing on Safari < 26 | Quietly invalidates the obvious lipsync architecture |
| 7 | **P053** | 3-finger redo collides with iOS Cut/Copy/Paste | One of two undo/redo gestures is blocked at OS level |
| 8 | **P033** | LBS volume loss / candy-wrapper | Breathing torsos visibly shrink — quality ceiling for the v2 demo |
| 9 | **P032** | Wrong skin-weight eviction (drops oldest) | Latent bug that randomises auto-bind quality |
| 10 | **P076** | Project schema unversioned | Any change to schema risks silently corrupting user projects |

---

## 7. Acceptance criteria for de-risking each Phase

A phase ships when its Blockers + High-severity problems have either been **fixed** or **explicitly accepted with a known-issue note**. Concretely:

### Phase 1 acceptance

- All 11 Phase-1 Blockers have a documented mitigation landed in code.
- The "canvas-input contract" doc (cross-cutting theme A) is checked in.
- Auto-save on iPad survives 10 sequential atlas swaps without QuotaExceeded.
- `webglcontextlost` reproducibly recovers state without restart.
- `pointercancel` rollback verified via `Cmd-Tab` mid-drag on every drag tool.

### Phase 2 acceptance

- Template Gallery (6-10 characters) ships before any Magic Animate code lands publicly.
- `magicCut()` has a chroma-key fallback for no-alpha images, demonstrated on `public/test-character.png`.
- Schema version field is checked on load, migration path tested 1→2.
- MP4 export verified on a real iPad in landscape + portrait.
- Two-finger-pan, pinch-zoom, long-press, and undo gestures all pass a 10-action cross-conflict test (no false positives).

### Phase 3 acceptance

- Lipsync uses `AudioContext` + `MediaRecorder`, not WebCodecs.
- Coach marks tested on a person who has never seen MMP — measurable 60-second time-to-first-share.
- VoiceOver narrates the canvas DOM mirror without "blank" announcements.
- Reduced-motion mode actually suppresses breathing default.

---

## 8. Open research questions

Things the four agents flagged but couldn't resolve from public sources:

1. **Actual iPad memory budget per origin on iOS 18** — Apple does not publish the number; field reports range 256–512 MB. Need a runtime probe.
2. **WebGL2 uniform vector limits on M-series iPads** — varies by chipset; some pre-M1 iPads return as low as `MAX_VERTEX_UNIFORM_VECTORS = 256`.
3. **iCloud Drive access from web Safari** — only via `<input type=file>`. No way to write back. This caps cloud sync ambitions.
4. **gifenc vs gif.js perf on real iPad GPU** — bench numbers are desktop-only in the literature; need our own measurement.
5. **`navigator.share` files cap exact number** — sources say ~100 MB; iPad behavior at the boundary is undocumented.
6. **Apple Pencil hover (iPadOS 17+) on Pencil 1** — research couldn't confirm if Pencil 1 fires hover events at all.

These six are good targets for the very first implementation spike — small probe code that measures the limits we couldn't read out of docs.

---

## 9. How to use this register

- **Before starting Phase N**, walk the table in §5 and confirm every Blocker has a mitigation owner.
- **When writing an ADR**, link the relevant Pxxx problem from the appropriate `07*-risks-*.md` sub-doc — that's where the citation lives.
- **When a problem is fixed**, mark it resolved in the sub-doc (don't delete) and update the heat-map here.
- **When new problems are discovered**, assign them Pxxx in the next available range (P100+, P200+, etc.) and append to the appropriate sub-doc.

This register is the canonical risk view for MMP. PLAN-v2 is the steering wheel; this is the hazard map.
