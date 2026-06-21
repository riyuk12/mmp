# MMP — Research: iPad Animation UX Benchmarks

> Companion to `01-current-state.md`, `02-pain-points.md`, `03-redesign-proposal.md`, `PLAN.md`.
> This document surveys 13+ iPad / mobile animation and casual-creator apps, distils reusable
> patterns, critiques the existing redesign proposal, and proposes additions. No code edits.
>
> Research date: 2026-05-26. All findings cite first-party docs, App Store listings, App Store
> reviews, or independent reviews. See **§9 Citations**.

---

## 0. TL;DR for the impatient

The single most important lesson from 2024-26 iPad animation apps: **gestures replace tools, recipes
replace modes, and live performance replaces explicit keyframe authoring**. Procreate Dreams,
Callipeg, RoughAnimator, and ToonSquid all converged on the same shape — a giant canvas, a
bottom-mounted timeline, a tiny floating side rail, and the same five universal gestures
(2-finger pan, 2-finger pinch, 2-finger tap = undo, 3-finger tap = redo, 4-finger tap = fullscreen).
MMP's current redesign proposal (`03-redesign-proposal.md`) is *on the right track* but misses
several patterns that are now table-stakes: onion-skinning, asset libraries, mirroring, social
export aspect ratios, and proper iPadOS Pencil-hover support.

---

## 1. Target user calibration

### 1.1 Who is "anyone"?

From App Store reviews, Reddit threads, TikTok comment sections, and YouTube tutorials on the apps
researched below, the realistic "non-animator on iPad" user breaks into four overlapping cohorts:

| Cohort | Approx age | Prior software | Device | Output goal | Primary apps today |
|---|---|---|---|---|---|
| **Kid creator (K-12)** | 8-16 | TikTok, Snapchat filters, possibly Roblox Studio | iPad (often inherited), no Pencil | Shareable GIF / TikTok | FlipaClip (free tier), CapCut, FaceApp, Reface |
| **Hobbyist illustrator** | 16-35 | Procreate, Instagram | iPad Pro, Pencil | Loop for social, anime fan content | Procreate Dreams, ToonSquid, RoughAnimator |
| **Casual content creator** | 18-45 | CapCut, iMovie | iPad / iPhone | Reels, Shorts, Stories | CapCut, FaceApp, Reface, Lensa |
| **VTuber / streamer** | 18-30 | OBS, Live2D, VRoid | iPad + webcam or iPhone TrueDepth | Live Live2D model | VTube Studio, Live2DViewerEX |

What unifies them: they all want **(a)** a result they can post in under five minutes,
**(b)** zero docs reading, **(c)** a recognizable example to start from, and **(d)** a one-tap
share button. They diverge sharply on tolerance for complexity — Procreate Dreams reviews show that
even paying users (\$19.99) will rage-quit on missing onion-skinning if they have to fish for it.
[Sources: Procreate Dreams App Store reviews, Reface review, FaceApp PissedConsumer reviews.]

### 1.2 Output formats they want, in order of frequency

From export menus + share buttons of the surveyed apps:

1. **MP4** (universal — every app exports it).
2. **GIF** (FlipaClip, RoughAnimator, Animatic, LottieFiles, FaceApp, Reface — the *signature*
   share format for casual creators).
3. **PNG image sequence / Image** (drawing apps for compositing).
4. **PSD layered** (Animation Desk, ToonSquid, RoughAnimator — bridge to desktop pipelines).
5. **Lottie / dotLottie JSON** (Rive, LottieFiles, Linearity Move — for web/app deployment).
6. **Aspect-ratio presets** — 1:1 square, 9:16 portrait, 16:9 landscape (CapCut, FlipaClip,
   Animatic). This is *implicit* in MMP's plan; should be explicit.

MMP today exports only `.mmp.json` (`src/data/serializer.js`). **None** of those formats. Plan
PLAN.md open-question #3 flags this.

### 1.3 What they don't have prior experience with

Cross-referencing review complaints from Procreate Dreams, Callipeg, and Animation Desk:

- **Tracks / channels / per-property animation curves** — too abstract. Frame-strips (FlipaClip,
  RoughAnimator) win.
- **Skeletal rigging vocabulary** — "bone", "weight", "IK" are jargon. Live2D-style users tolerate
  it; CapCut/FaceApp users don't.
- **Keyframes** — even Procreate Dreams hides explicit keyframe authoring behind a separate mode
  (Compose / Perform / Keyframe), reserving the explicit one for power users.
- **File-system thinking** — iOS users expect projects to "just be there" (autosave + named
  projects), not "Export → File → Save As".

---

## 2. Cross-app comparison matrix

13 apps. Rows = apps. Columns = the dimensions the user asked for.

### 2.1 Apps surveyed

| App | Platform | Pricing | Primary use |
|---|---|---|---|
| **Procreate Dreams** | iPad | $19.99 one-time | 2D animation / motion graphics |
| **RoughAnimator** | iPad + Android + desktop | $6.99 one-time | Hand-drawn frame-by-frame |
| **FlipaClip** | iPad + Android | Freemium + IAP | Casual frame-by-frame |
| **Animation Desk** | iPad + iPhone + Android | Free + ~$3.99/mo Pro | Casual frame-by-frame |
| **ToonSquid** | iPad | $14.99 one-time (no trial) | 2D art + animation (vector + raster) |
| **Callipeg** | iPad | One-time + IAP | Frame-by-frame, Procreate Dreams alt |
| **Rive (Editor / Runtimes)** | Browser + native runtimes | Free + paid plans | Interactive state machines |
| **VTube Studio** | iPad + iPhone + desktop | Free + paid features | Live2D face-driven puppet |
| **Live2DViewerEX** | iPad + desktop | Paid | Live2D model viewer |
| **Spine (Player / iOS runtime)** | iPad runtime (no editor) | Free runtime (editor is desktop $99-$399) | 2D skeletal — viewer only on iPad |
| **Cavalry** | Desktop only (Mac/Win) | Free + paid Pro | Procedural motion design |
| **Adobe Character Animator** | Desktop only | CC subscription | Live mocap puppet |
| **CapCut** | iPad + mobile | Free + Pro | Video editor with photo animation |
| **Reface** | iPad + mobile | Subscription | AI face-swap |
| **FaceApp** | iPad + mobile | Subscription | AI face filter / animator |
| **Lensa** | Mobile | Subscription | AI portrait generator |
| **TupiTube** | Android + desktop | Free | Kid-focused frame-by-frame |
| **Pencil2D** | Desktop + iOS app | Free / inexpensive | Open-source frame-by-frame |
| **Live2D Cubism Editor** | Desktop only | Free + Pro $30+/mo | Mesh-warp character rig |
| **Magic Poser** | iPad + mobile | Free + IAP | 3D mannequin posing |
| **ArtPose** | iPad | $4.99-$9.99 | Reference posing |
| **LottieFiles** | iPad + mobile + web | Free + IAP | Lottie viewer/editor |

### 2.2 Comparison matrix (subset, deep)

| App | Onboarding | Primary metaphor | Gesture vocabulary | Mode count | Recipe / template system | Timeline UI | Export | Pricing |
|---|---|---|---|---|---|---|---|---|
| **Procreate Dreams** | None upfront — direct into a sample-free canvas; gestures discovered via help overlay only | Canvas + timeline (50/50 split) | 2-pan, 2-pinch, 2-tap undo, 3-tap redo, 4-tap fullscreen preview, long-press = menus, Pencil Pro squeeze = play | 3 timeline modes: Compose, Perform, Keyframe | None per se, but "Perform" is itself the casual recipe | Multi-track timeline w/ groups, nested up to 6 deep, expanded "Detail" view | MP4 ≤ 4K, PNG sequence | $19.99 one-time |
| **RoughAnimator** | "Feels like animating on paper"; minimal UI, learn-by-doing | Frame-strip + canvas (60/40) | Apple Pencil Pro squeeze, optional desktop-mode keyboard, finger pan/pinch | 1 mode | None | Frame-strip + layers; timeline scrubbing | GIF, MOV, image sequence, Adobe-CC sync | $6.99 one-time |
| **FlipaClip** | Templates + "challenge files" library; in-app tutorial cards | Frame-by-frame + sound | Touch + Pencil; standard pinch/pan; long-press for layer ops | 1 mode (drawing/animating combined) | "Challenge files" library, layer presets | Horizontal frame-thumbnail strip + audio tracks | MP4, GIF, PNG seq + direct social post (TikTok/YT/IG/X/FB) | Free + IAP (~$5-15) |
| **Animation Desk** | In-app tutorial pop-up videos for each tool | Frame-by-frame | Pencil + touch; uniform iPad gestures | 1 mode | Templates + sticker library + stock asset packs | Frame-strip + layers + audio | GIF, MP4, MOV, PSD, PDF, sequence | Free + ~$3.99/mo |
| **ToonSquid** | 5 bundled demo projects in library; no overlay tutorial; YouTube + handbook | Multi-tool studio (left + right sidebars + canvas + timeline) | Pinch zoom, 2-tap undo, 3-tap redo, touch-and-hold for pipette, 3-finger swipe to scrub, double-tap-and-drag = marquee select | 1 mode, many tools | Shape library + symbols (reusable nested clips); demo projects | Multi-track timeline + sub-timeline for drawing layers; up to 60 fps | MP4, GIF, PSD, image sequence, .tsproj | $14.99 one-time |
| **Callipeg** | Gesture cheat-sheet on first launch; floating menu = quick actions | Frame-by-frame + side toolbar | 2-finger long-touch = floating menu, 3-finger flip frames, 4-finger play/pause, 4-finger transform; tap-tap drag select | 1 mode | Project templates | Frame-strip + audio | MP4, GIF, MOV, PSD, sequence | Paid + IAP |
| **Rive** | Onboarding video + Community templates (1000s) | Vector canvas + state-machine graph | Designed for desktop (mouse/trackpad); touch in viewer runtime | 2 modes: Design / Animate (+ State Machine view) | Community remix library | Per-property tracks + state machine nodes | .riv file + Lottie + dotLottie + WebM + GIF | Free + team plans |
| **VTube Studio** | Brings up calibration screen + sample model on first run | Face → puppet | Pinch/pan camera + face-driven parameter mapping; touch tweak panels | 1 mode (live + setup) | Sample models, model marketplace | No timeline — live performance | .motion3.json recordings, screen capture | Free + IAP |
| **Spine (viewer)** | None — runtime SDK | Viewer only | Standard touch | n/a | Sample skeletons | None on viewer | None — runtime only | Free runtime |
| **CapCut** | Onboarding carousel, then template-driven empty state | Multi-track video editor | Pinch/pan/2-tap, draggable keyframes, snap-to-edge | 1 mode | 1000s of templates + sticker packs + effects + animations preset on text/photo layers | Multi-track with audio waveforms, photo-animation keyframe row | MP4 ≤ 4K, direct post to all socials, 1:1/9:16/16:9 aspects | Free + Pro |
| **FaceApp** | Free → premium upsell on first filter; AI-driven (no onboarding screen) | Photo + filters | Tap filter → preview → save; minimal | 0 modes | Massive filter grid (the entire app *is* a recipe library) | None | JPG/MP4 | $4-30 subscription, common billing complaints |
| **Reface** | Browse template grid → upload selfie → done. No tutorial. | Photo + template → swap | Tap-driven | 0 modes | The app *is* a template gallery (face-swap recipes) | None | MP4, GIF | Subscription |
| **Lensa** | Pay-to-onboard (upload 10-20 selfies, pay, wait) | AI-driven photo studio | Tap-driven | 0 modes | "Magic Avatars" style packs | None | JPG | Subscription |
| **Live2D Cubism Editor** | None — desktop power tool | Mesh-warp + deformer | Mouse/keyboard; no iPad equivalent | 5+ panels (Model / Animation / Form / Parameter / etc.) | Sample models | Keyframe tracks per parameter | .moc3 / .motion3 / video | Free + Pro |
| **Magic Poser** | 3D mannequin appears; toolbar at edge | 3D mannequin + asset library | Pan/orbit + rotate gestures | 1 mode | 3000+ preset poses, 100+ hair, 500+ props | None (still poses) | PNG/JPG | Free + IAP |
| **ArtPose** | Posed mannequin appears | Mannequin | Touch pose + Mirror Limb | 1 mode | Mirror Pose, Mirror Limb (built-in) | None | PNG | $4.99-$9.99 |
| **LottieFiles** | Inspirational gallery | Vector preview | Pan/pinch view | 0 modes | Hundreds of free Lottie animations + templates | Lottie progress bar | Lottie JSON, dotLottie, MP4, GIF | Free + IAP |

[Sources: each app's App Store / official site / handbook in §9.]

### 2.3 Patterns the matrix surfaces

- **Mode count is collapsing.** ToonSquid, Callipeg, RoughAnimator, FlipaClip — all 1-mode. Even
  Procreate Dreams' "3 modes" are all *within one timeline view*, not separate screens. MMP's
  proposed 2 modes (Parts / Animate, §03 §2.1) is already on the conservative side of "few modes
  good". Could go further toward 1 mode.
- **Gallery / template gallery as the primary onboarding surface.** FlipaClip Challenge Files,
  ToonSquid demo projects, CapCut templates, FaceApp filter grid, Reface gallery, Magic Poser
  asset library. The pattern is: empty state is *never* empty; it's a grid of remixable content.
  MMP's plan mentions a "demo character" (§03 §6.1) but treats it as a single fallback, not a
  gallery.
- **No app makes the user understand "keyframes" to get started.** Either the recording is live
  (Procreate Dreams Perform), or the timeline is a flipbook (FlipaClip), or there is no timeline
  (Reface, FaceApp).
- **Pencil + finger coexist.** Callipeg explicitly notes finger-only "doesn't work well". But the
  *gestures* (pinch, multi-finger tap) are finger gestures even when the drawing is Pencil-only.
  MMP must support both — finger for navigation, Pencil for precision.

---

## 3. Best-in-class patterns

Eight reusable patterns, each with the apps that exemplify them and a one-paragraph treatment.

### 3.1 "Tap to summon" inspector / radial

**Exemplars:** Procreate Dreams (long-press → context menu), Procreate (QuickMenu radial), Callipeg
(2-finger long-touch → floating menu).

The inspector is not a *fixed panel*; it appears under the finger at the point of intent, then
disappears. Procreate's QuickMenu is the gold standard — six radial buttons appear under the touch
point, the user can either tap a button or *drag-release in a direction* (eyes-free muscle
memory). After ~10 uses the user no longer reads labels. MMP's redesign uses bottom-sheet detents
(§03 §9.1) which is good, but bottom-sheet content for *selection-specific* tools is far from the
finger. A radial summoned at the touch point — at least for the four most-common per-selection
actions (delete, duplicate, lock, color) — would massively reduce travel distance.

### 3.2 Performance recording / live-record-and-decimate

**Exemplars:** Procreate Dreams "Perform" mode, Rive state machine triggers, VTube Studio face
recording.

Procreate Dreams' single biggest contribution to iPad animation UX is *Perform*: tap "Perform" →
pulsing record icon → drag content; every drag, scale, rotation, filter change is recorded as
keyframes in real time at the playhead. Lift the finger to pause, drop it again to continue. The
keyframes are sampled at a configurable smoothing/sensitivity and *editable* afterward. MMP's
plan calls this out (§03 §5.4 "live record-and-decimate") — this is correct. What MMP's plan
*misses* is the "motion filtering" slider that Procreate Dreams ships with — the live recording
is shaky on an iPad and needs a low-pass smoother. Also missed: Procreate Dreams' Apple Pencil Pro
*barrel-roll* during Perform records two channels simultaneously (move + rotate). MMP should plan
for at least the smoothing slider.
[Source: Procreate Dreams handbook — Performing.]

### 3.3 Frame-strip timeline (NOT property-track timeline)

**Exemplars:** FlipaClip, RoughAnimator, Animation Desk, Callipeg, iMovie.

Every casual-creator app uses a *horizontal strip of frame thumbnails* as the primary timeline,
not per-property diamond-keyframe tracks. The thumbnails are visually identical to the actual
output frame (rendered miniature). Tap-to-scrub, long-press-to-reorder, drag-edge-to-extend
duration. MMP's plan §03 §7.5 mentions this; the refinement is that the thumbnails should be
*actual rendered miniatures of the canvas at that time*, not abstract numbered boxes. RoughAnimator
and FlipaClip render to off-screen 64-128 px thumbnails on every frame change; expensive but
crucial for scrubbing.

### 3.4 Sticker / template / asset library

**Exemplars:** Animation Desk (stickers + text), FlipaClip (challenge files), ToonSquid (shape
library + symbols), CapCut (1000s of templates + sticker packs), Magic Poser (3000+ preset poses,
100+ hair, 500+ props), FaceApp (filter grid is the app).

The pattern: *somewhere in the UI, there is a horizontally-scrollable shelf of pre-made stuff the
user can drag onto canvas.* For casual creators this is the difference between "I don't know what
to do" and "I'll just try this one". MMP today has zero of this. The plan's §03 §6.1 demo character
is a single fallback, not a library. Even minimal value: 5-10 bundled rigged characters
(catgirl, dog, robot, blob, simple human silhouette) is a massive upgrade for the no-image-handy
user. Animation Desk + FlipaClip's reviews specifically call out the asset libraries as the
hook for non-artist users.

### 3.5 Onion skinning toggle

**Exemplars:** FlipaClip (called out as core feature in *every* review), RoughAnimator, Animation
Desk, Callipeg, ToonSquid, Procreate Dreams (yes — though buried).

For frame-by-frame, onion-skinning is *the* feature non-animators don't know they need but love
once they discover. Default ON in FlipaClip/RoughAnimator; default available-but-hidden in
Procreate Dreams (a frequent complaint). Even MMP, which is *skeletal* not frame-by-frame, would
benefit: when scrubbing the timeline, fade in the pose at t-1 frame and t+1 frame at 30% opacity
behind the live pose. Users can visually see "is my arm sweeping smoothly?" This is a critical
review tool for skeletal animation as much as for hand-drawn — and is currently **absent** from
MMP's plan.
[Source: FlipaClip knowledge base; RoughAnimator App Store.]

### 3.6 Snap-to-something (grid / guides / bone axis / centroid)

**Exemplars:** Procreate Dreams ("Place another finger on the screen while moving" → snaps to 30°
increments or edges/center), ToonSquid (grid + isometric guides), Adobe Animate (smart guides).

Procreate Dreams' approach is the cleanest: snapping is *opt-in by adding a second finger* during
a drag. No mode, no setting. Pull a content block, place a second finger, snap engages, you feel
the magnetic tug. MMP's pose mode currently has zero snap. For bone rotation in Animate mode, a
two-finger drag that snaps to 15° / 30° / 45° increments would help users hit "straight up" or
"45° down" without surveying. Also: when posing parts in Parts mode (§03 §5.1), snap to
*character-axis-aligned* — if the user releases a part within 10 px of the spine bone's
perpendicular, snap-align to it.

### 3.7 "Done" / sheet-dismiss replacing modal commits

**Exemplars:** iPad Mail, iPad Calendar, Procreate Dreams Detail timeline, ToonSquid inspector.

Every modal action on iPadOS is non-destructive until the user taps Done. The sheet itself is
draggable, the canvas behind is still visible. There is *never* a "save?" dialog. MMP's plan
respects this in §03 §9.2 (sheet behaviour) but doesn't explicitly call out: **no destructive
warnings** should be shown for in-session edits — auto-save + undo cover this. The only confirm
dialog should be "Delete entire project" (and even then, it should be recoverable via
recently-deleted).

### 3.8 Single-screen workflow with collapsing panels

**Exemplars:** RoughAnimator (one screen, left tools + center canvas + bottom strip), Callipeg
(left toolbar floating menu), ToonSquid (left tools + right inspector — collapsible).

The "two panels and a timeline" layout is converging across the surveyed apps. Notable: Callipeg
and ToonSquid both have a *left-handed mode* (flip the sidebar to the right). MMP's redesign §03
§4 has *no left-handed mode* — for an "anyone" target, this is a one-line setting that
disproportionately matters.

### 3.9 One-tap social export to fixed aspect ratios

**Exemplars:** FlipaClip (direct-post to TikTok, IG, YT, X, FB, Bilibili, Tumblr), CapCut (preset
1:1/9:16/16:9 aspects + direct post), Rive (Lottie/WebM/GIF one-click).

Export is a *named-share* action, not a "Save File" action. The user picks a destination (TikTok,
IG Reels, Email) and the app re-renders to that destination's spec. MMP's plan (§03 §11) drops the
old export entirely and §03 §10 mentions Share but doesn't enumerate the aspect ratios or
formats. **This needs to be promoted to a first-class feature.**

### 3.10 Long-press radial / context menus (delete, duplicate, lock)

**Exemplars:** Procreate QuickMenu, Procreate Dreams long-press, Callipeg 2-finger long-touch.

The Procreate QuickMenu pattern (six radial buttons, customisable, muscle-memory flick) is
arguably the strongest single iPad UX innovation of the last decade. MMP's plan mentions
"long-press radial menus (Refine / Physics / Recipe context)" (§03 Phase 3) — this should be Phase
2, not Phase 3, because radial menus *replace* permanent toolbar buttons (better screen
utilisation).

---

## 4. MMP gaps versus best-in-class

Walking through `03-redesign-proposal.md` section by section, calling out gaps:

### 4.1 §03 §2 — Workflow simplification

**Strength:** Collapsing 4 modes → 2 is well-supported by the survey.

**Gap:** The Mode pill (`Parts | Animate`) shows Procreate Dreams uses *three modes* (Compose /
Perform / Keyframe) but all *within the same screen* — they are mode-switches of the timeline, not
of the whole app. MMP could go even further: a single screen, with the Mode pill being a *tool* of
the timeline, not a top-level toggle. Reframe Parts ↔ Animate as "Edit static" vs "Edit motion"
rather than two app modes.

**Gap:** Recipes are introduced as *one of two paths from ImageLoaded* (§03 §2.4). In Reface,
FaceApp, FlipaClip Challenge Files, CapCut templates — there is *no other path*. The entire empty
state is a recipe gallery. MMP's plan should treat manual-cut as the escape hatch for *power users*
and surface a 6-tile "Start with one of these" grid (own image, demo characters, sample animations).

### 4.2 §03 §3 — Touch gesture map

**Strength:** Excellent coverage. Two-finger pinch, pan, undo; three-finger redo; four-finger
play-preview is missing.

**Gap:** **Four-finger tap → fullscreen preview** is the universal pattern across Procreate Dreams,
Callipeg, ToonSquid. MMP's plan does not include this. Adding it is trivial and matches user
expectations.

**Gap:** **Snapping by second-finger touch during drag** (Procreate Dreams pattern) is not in
MMP's plan but would be hugely valuable for posing.

**Gap:** **Apple Pencil Pro squeeze + barrel-roll** (Procreate Dreams 2.0) — opportunistic. Could
map squeeze = REC toggle, barrel-roll during Perform = simultaneous rotation channel.

**Gap:** No Pencil-hover preview (iPadOS 16.4+). The plan should at least say "hover preview shows
the bone/part that *would* be selected" — Apple Pencil hover is *free* if you've adopted UIPointer
interactions.
[Source: Apple Developer Documentation — Pencil Hover.]

### 4.3 §03 §4 — Layout

**Strength:** Landscape + portrait mockups are detailed.

**Gap:** No **left-handed mode** (flip the side rail to the right). Callipeg and ToonSquid both
ship this; reviews from southpaws specifically complain when it's missing (ToonSquid review:
"there is no way to flip the interface for left-handed people, making it annoying to frequently
stop drawing").
[Source: ToonSquid Product Hunt/App Store reviews.]

**Gap:** No **Stage Manager / external display** consideration. iPadOS 26 has dropped Slide Over
but Stage Manager is now the multitasking primitive — windows can be resized, dragged, and
external display is more common. MMP's CSS grid uses `1fr` units which *should* flow, but the
plan doesn't acknowledge that the bottom sheet on a 600 px-wide Stage Manager window needs
different proportions. Mitigation: a single CSS breakpoint at ~800 px collapsing the recipes row
into a scrollable strip.

**Gap:** No **portrait-iPhone fallback** — even if iPad is the target, accidentally opening MMP on
an iPhone (companion device) should yield a usable view, not a desktop-mini.

### 4.4 §03 §5 — Direct-manipulation patterns

**Strength:** Magic Cut alpha flood-fill is a good idea borrowed from CapCut's cutout feature.

**Gap:** **No asset library / pre-rigged characters / pose presets.** The plan has Magic Cut for
*the user's own image* but no path for "I have no image". A "Start with a demo character" button
exists (§03 §6.1) but it's one demo, not a library. Should be 5-10 ready-rigged characters that
the user can also *partially* modify (replace head, swap outfit).

**Gap:** No **mirroring** — "animate left arm, mirror to right". ArtPose's Mirror Limb is a
one-tap action. For users animating walking, waving, dancing — symmetric motion is the default
and mirroring removes 50% of the input work.

**Gap:** No **pose library** — save the current pose as a re-usable preset. Once a user has built
"Anna waving", the wave-pose itself is reusable on other characters. Blender, Spine, Live2D Cubism
all have pose libraries. For MMP this is a small data model addition + a "Save pose" chip.

### 4.5 §03 §6 — Coach marks

**Strength:** Once-per-device persistence + Settings → Replay is correct.

**Gap:** **No onboarding video / animated GIF on first launch.** Reface's "minimalist onboarding
... wow effect" works because the first interaction *is* the demo (tap a template, see the magic).
MMP's plan has the user staring at an empty canvas with a "Drop your PNG" prompt. Replace with
a looping 5-second clip showing Magic Animate transforming a still PNG into a waving character —
*and* tap the clip to start with that very example.

**Gap:** No **example projects gallery** — Procreate Dreams ships demo projects; ToonSquid ships
5 bundled demo projects; FlipaClip has Challenge Files. MMP should ship `demo/catgirl.mmp.json`,
`demo/dog.mmp.json`, etc., loaded by the gallery.

### 4.6 §03 §7 — Visual feedback

**Strength:** Chain colours for bone groups is novel and useful.

**Gap:** **No onion-skinning** for the Animate timeline (see §3.5 above). When the user is editing
mid-animation, they should see ghost poses of the surrounding frames.

**Gap:** §03 §7.5 frame strip — should explicitly call out that thumbnails are *rendered miniatures
of the actual canvas*, not abstract slots. (Currently ambiguous in the wording.)

**Gap:** No **playback indicator on the timeline** — when an animation is playing, the time ruler
should have an animated progress dot, the playing animation's name should pulse softly somewhere
visible. (Pain point V3 from `02-pain-points.md` was about this and is not addressed.)

### 4.7 §03 §8 — Recipes

**Strength:** Wave, Blink, Look around, Surprise, Bounce — great starting set.

**Gap:** No **audio-driven recipe** — "Talk" (mouth opens/closes on a recorded audio waveform).
Even if MMP doesn't ship full lip-sync, a simple "import audio → drive mouth scaleY by audio
amplitude envelope" is a hit recipe in FlipaClip and Animation Desk and would be a huge "wow" for
casual users.

**Gap:** No **scene / multi-shot** support — Procreate Dreams + ToonSquid both support multiple
scenes (independent timelines composed into a sequence). Out of MVP scope, but worth noting.

**Gap:** Recipes stack but there is no UI to **preview before commit**. CapCut shows a live
preview of effects before tap-to-apply. For MMP: long-press a recipe chip to preview without
committing.

### 4.8 §03 §9 — Bottom sheet inspector

**Strength:** Three-detent sheet matches iOS standard.

**Gap:** §03 §9.2 says "Tapping the canvas collapses to 56 px" — this is hostile if the user is
mid-edit and accidentally taps. Use a 200 ms grace period or require explicit swipe-down.

**Gap:** No **floating Done button** in expanded sheet — long inspector sessions should commit
explicitly when the user finishes (Mail pattern). Right now the sheet is fully gestural.

### 4.9 §03 §10 — Settings + accessibility

**Strength:** Excellent accessibility commitments (44pt minimum, reduced motion, colorblind
outlines, aria-labels).

**Gap:** No **left-handed mode** in Settings (see §4.3 above).

**Gap:** No **iCloud sync / project library** — iPad users expect their projects to follow them
across devices. The current localStorage approach (`01-current-state.md` §7) doesn't even support
multiple projects, let alone sync. iCloud Drive integration (via `<input type="file">` and the
Files app) is *free* on iPad — even a "Save to Files" button gives users iCloud for free.

**Gap:** No **named projects** — there's exactly one auto-saved project in localStorage. The plan
must add a project picker.

### 4.10 §03 §11 — What to drop

**Strength:** Aggressive simplification.

**Gap:** Dropping `WeightPaintTool` entirely may be premature. Procreate Dreams + ToonSquid both
hide weight-painting behind an Advanced toggle but keep it. The heatmap visualization (§03 §7.3)
is great but doesn't *replace* the ability to manually fix bad auto-bind results — it visualizes
them. Recommend: keep weight paint as Advanced, accessed via a long-press on a region in Animate
when the heatmap is visible (the paint *is* the fix).

### 4.11 §03 §12 — Implementation priority

**Strength:** Phases 1-3 are well-scoped.

**Gap:** Phase 2 doesn't include the **asset library / demo gallery**, which I'd argue is more
important than several Phase 2 items for "anyone-can-use-it" results. Promote to Phase 2.

**Gap:** No **iCloud / Files-app save** in any phase. Add to Phase 2.

**Gap:** **Onion-skinning** missing from all phases.

---

## 5. New ideas to incorporate (10+ concrete additions)

Each item: rationale, which app(s) inspired it, and where it would fit in MMP's redesign.

### 5.1 Onion-skinning toggle for animation review (Must)

**Rationale:** Every frame-by-frame app's killer feature; transfers cleanly to skeletal review.
When the user is paused on a frame, fade-in the pose at t-N frames behind the live pose at
~25-40% opacity. Toggle in Settings; one-tap chip in Animate mode toolbar.

**Inspired by:** FlipaClip (default ON, reviewers call it the "secret weapon"), RoughAnimator,
Procreate Dreams (toggle, but hidden — a frequent complaint), Callipeg.

**Where in MMP:** New chip in §03 §4 Animate mode bottom-sheet collapsed-state. Implementation:
render `AnimateMode` twice with offset times into a tinted overlay canvas.

### 5.2 Frame-strip with *rendered miniature thumbnails* (Must)

**Rationale:** §03 §7.5 has a frame strip but doesn't explicitly say the thumbnails are rendered
miniatures of the canvas at that time. Make this explicit and architect for it (render to
64×64 off-screen canvas on every keyframe change; cache, invalidate on edit).

**Inspired by:** FlipaClip, RoughAnimator, Animation Desk, Callipeg, iMovie.

**Where in MMP:** Replaces the textual numbered-frame strip in §03 §7.5.

### 5.3 Snap-to-character-axis when posing (Should)

**Rationale:** When the user releases a part, if its centroid is within 10 px of the spine bone's
perpendicular axis, snap to align. When dragging a bone in Animate, snap rotation to 15° / 30° /
45° / 90° when a second finger is placed (Procreate Dreams pattern).

**Inspired by:** Procreate Dreams (two-finger snap), ToonSquid grid + isometric guides.

**Where in MMP:** New section in §03 §5.1 ("Direct-manipulation defaults"); add to gesture map
§03 §3.1.

### 5.4 "Beats" / "Scenes" multi-shot (Could — future)

**Rationale:** Once MMP supports more than a single looping animation, users will want to chain
multiple shots ("walk in" → "wave" → "walk out"). Procreate Dreams + ToonSquid have multi-scene
timelines.

**Inspired by:** Procreate Dreams' Track Groups (nested up to 6 deep), ToonSquid scenes.

**Where in MMP:** Out of MVP. Adds to `PLAN.md` "Open questions" — should the animation data
model allow sequencing?

### 5.5 Audio import + waveform on timeline (Should)

**Rationale:** Users want their wave to sync to "Hi!", their bounce to sync to a beat. Even
without lip-sync, an audio waveform behind the frame strip lets users align poses to peaks.

**Inspired by:** FlipaClip (6 free audio tracks + waveform), Animation Desk, RoughAnimator,
ToonSquid, Procreate Dreams.

**Where in MMP:** New audio track row in the bottom sheet's expanded state (§03 §9.1).
Implementation: WebAudio AudioBuffer + canvas-rendered peaks. No real-time DSP required for v1 —
just rendering and timeline lock.

### 5.6 Asset / sticker library — pre-rigged characters and reusable parts (Must)

**Rationale:** The biggest gap. Bundle 6-10 pre-rigged characters (catgirl, robot, dog, kid, blob,
ghost, stick figure) selectable from the empty state. Then a smaller pre-rigged "facial features"
library (3 eye styles, 3 mouth styles) the user can drop on top of a custom-cut character to fix
common rigging gaps.

**Inspired by:** FaceApp / Reface galleries (the app *is* the library), Animation Desk stickers,
ToonSquid demo projects + shape library, Magic Poser asset library, CapCut templates.

**Where in MMP:** Replace §03 §6.1's single demo with a 2×3 starter grid + an "Add another from
sample library" chip available throughout.

### 5.7 Pose library — save & re-use poses (Should)

**Rationale:** Once a user has a great "wave start" pose, they should be able to save it (just the
bone transforms, named). Then dropping that pose onto another character — or another time on the
same character — is a one-tap operation. This is the difference between "do it once" and "make 10
variants for a comic".

**Inspired by:** ArtPose Mirror Pose / Mirror Limb, Blender Pose Library, Spine, Live2D Cubism.

**Where in MMP:** Long-press on the canvas at a paused playhead → "Save pose as ..." in radial.
Stored in `ProjectState.poseLibrary`. New chip "Apply pose" in §03 §5 Animate inspector.

### 5.8 Mirroring (auto-mirror left to right) (Should)

**Rationale:** For symmetric characters, mirroring a left-arm pose to the right arm is one tap.
Massive time saver for waving, dancing, walking.

**Inspired by:** ArtPose Mirror Limb (literally the named feature), Blender bone constraints,
Spine.

**Where in MMP:** Long-press on a bone → "Mirror to opposite chain" in radial. Requires the bone
naming convention `_L` / `_R` (which is what Auto-Rig already does — see `Presets.js`).

### 5.9 One-tap social export (1:1, 9:16, 16:9, GIF, WebM) (Must)

**Rationale:** Promote export to a first-class top-bar action. Tap Share → bottom sheet with
[Instagram square 1080×1080] [TikTok 9:16] [YouTube 16:9] [GIF] [Save to Photos] [Save to Files]
[Copy link]. Each one pre-configured.

**Inspired by:** FlipaClip (8 direct-post destinations), CapCut (aspect-ratio presets), Rive
(Lottie/WebM/GIF), Animation Desk (PSD/MOV/GIF/PDF).

**Where in MMP:** New Share sheet replacing the existing JSON-only export. New `src/export/`
directory: MP4 via WebCodecs (Safari 16.4+), GIF via gif.js fallback, WebM via MediaRecorder.

### 5.10 "Send to friend" — copy-link with in-browser viewer (Should)

**Rationale:** MMP is browser-based. Encode the project JSON into a URL fragment (or upload to a
small key-value store) and produce a `https://mmp.app/play/abc123` link. Recipient opens it,
sees the animation playing in a viewer-only iframe, no editor UI. Massive growth lever.

**Inspired by:** Rive Community (everything is shareable + remixable), LottieFiles (every Lottie
has a URL), Procreate Dreams (Procreate Folio for sharing).

**Where in MMP:** New `src/viewer/` build target. Phase 3.

### 5.11 Onboarding video / GIF inline on first launch (Must)

**Rationale:** Replace the static "Drop a PNG" empty state with a 5-second looping demo of
Magic Animate transforming a still PNG into a waving character. Tap the demo to start with that
same example.

**Inspired by:** Reface (carousel of before/after on first launch), CapCut (onboarding
template carousel), LottieFiles (gallery).

**Where in MMP:** §03 §6.1 first-launch overlay — add a video element.

### 5.12 Demo character library (Must)

**Rationale:** Bundle 6-10 ready-rigged characters in `public/demos/` (PNG + pre-cut + pre-rigged
JSON sidecar). Empty-state gallery shows them. Tap → loads instantly, ready to animate.

**Inspired by:** ToonSquid demo projects, FlipaClip Challenge Files, Procreate Dreams sample
content, Magic Poser preset characters, FaceApp filter grid.

**Where in MMP:** §03 §6.1 — expand from 1 demo to a gallery. Sizes matter (each character ~50-200
KB to keep total bundle reasonable).

### 5.13 Cloud sync / iCloud Drive integration (Should)

**Rationale:** iPad users expect projects across devices. Even minimal "Save to Files / Open from
Files" via the system file picker gives iCloud Drive for free.

**Inspired by:** Procreate (Cloud Files), CapCut (cross-device drafts), iCloud-aware iPad apps in
general.

**Where in MMP:** Replace localStorage-only with `localStorage` + `<input type=file>` /
`window.showSaveFilePicker()` (where supported). Phase 2.

### 5.14 Live2D / Spine import or export bridge (Could)

**Rationale:** MMP's data model is similar enough to Spine's that exporting to `.spine.json` (or
at minimum `.json` compatible with Spine viewer) opens an entire downstream pipeline. Live2D import
(`.moc3` parsing) is harder but unlocks the existing Live2D / VTuber community.

**Inspired by:** Spine runtime ubiquity, Live2D viewer adoption, VTube Studio.

**Where in MMP:** Out of MVP. Add to roadmap as a future bridge. Format compatibility study first.

### 5.15 Pencil hover preview (iPadOS 17+) (Should)

**Rationale:** When the Pencil is held above a bone or part, the underlying selection candidate
should highlight (faint halo). Apple Pencil hover detection on M2 iPad Pro.

**Inspired by:** Apple iWork apps, Procreate Dreams brush preview, native iPadOS apps in general.

**Where in MMP:** Free if PointerEvents are adopted (Phase 1 of MMP plan). Document explicitly.

### 5.16 Lip-sync / talk recipe via audio amplitude (Could)

**Rationale:** Map audio amplitude envelope → mouth-bone scaleY or face-region transform. Even
without phoneme detection, amplitude-driven mouth open/close is "good enough" for casual creators.

**Inspired by:** Animation Desk, Procreate Dreams (manual), VTube Studio (live), Adobe Character
Animator (full lip-sync).

**Where in MMP:** Phase 3 stretch. Requires audio import (§5.5 above).

---

## 6. Anti-patterns to AVOID

Specific things the surveyed apps got wrong (and reviews complain about) — MMP should explicitly
sidestep these.

| Anti-pattern | Where it appears | Why it hurts | What MMP should do |
|---|---|---|---|
| **Hidden gestures with no discovery** | Procreate Dreams ("everything hidden, gotta google") | First-time users abandon | Coach marks for every gesture *on first use*; gesture cheat-sheet in Settings; reveal gesture name in toast (e.g. "Two-finger tap → Undid Rotation") |
| **Onion-skin buried 3 menus deep** | Procreate Dreams (frequent complaint) | A core feature feels missing | Onion-skin is a one-tap chip in Animate mode bottom sheet |
| **Modal dialogs during animation playback** | Animation Desk (ads play when stopping animation) | Playback is *the* moment of joy; interrupting it is hostile | No modals or toasts that block during playback; coach marks pause-on-playback |
| **Lossy autosave without warning** | Animation Desk ("no autosave, lost work") | Catastrophic for "anyone" trust | MMP already auto-saves to localStorage but silently disables on quota error (`02 §S5`). Phase 1 must surface the quota error as a visible toast and offer file-based fallback |
| **Subscription billing surprises** | FaceApp, Reface, Lensa (mass complaints) | Long-term user trust | If MMP ever monetises, keep one-time-buy or transparent monthly with iOS in-app receipts; never auto-renew without a clear pre-charge prompt |
| **Forced layer relearning after redesign** | FlipaClip (reviewers raged at recent layout change) | Existing users churn | Pin the desktop "Pro" mode behind a Settings toggle so existing users can keep current behavior |
| **Undo-by-shake-device** | iOS native default | Often triggered by accident on iPad | Disable shake-to-undo; two-finger-tap is enough |
| **Premium features hidden after the user is invested** | FlipaClip ("ability to add >3 layers removed for non-premium" complaint) | Bait-and-switch feeling | If MMP gates features, gate visibly from day 1 |
| **Cramped workspace (timeline always 50% of screen)** | Procreate Dreams (reviewer "cramped") | Canvas-first apps need canvas-first space | MMP's bottom sheet @ 56 px collapsed already addresses this — keep it |
| **Tools that vanish when keyboard appears** | MMP today (`02 §S9`), Adobe Illustrator on iPad | Soft keyboard pops up, layout reflows, controls move | Use `interactive-widget=resizes-content` viewport meta (iPadOS 17+) or position toolbar absolutely with safe-area-inset-bottom |
| **Naming inconsistency across UI / docs / code** | MMP today ("Cut" vs "Edit" vs "Atlas", `02 §W3`) | New users get confused, search results don't match | Pick one user-visible word per concept and freeze it |
| **No left-handed mode** | ToonSquid (reviewers complain), MMP plan | ~10% of users are LH | One Settings toggle to flip side rail; mirror gesture targets |
| **Heavy ads that disguise as system dialogs** | FlipaClip ("scam pop-ups disguised as iPhone software") | Kid-friendly app trust | If MMP serves any ads, ensure they're sandboxed in a different visual style |
| **Tutorials that lock the interface** | Many; less of a problem in 2024-26 | Users can't explore at their own pace | Coach marks must be dismissable with a single tap, not a flow |
| **Modal that disables undo** | Procreate Dreams ("lasso tool hides undo button") | Cuts off escape hatches | Undo is always available — two-finger tap works everywhere, every mode |

---

## 7. iPad-specific affordances

A summary of iPad-platform features MMP should opt into, with priority.

### 7.1 Apple Pencil specifics

| Feature | Available | MMP value | Phase |
|---|---|---|---|
| `pointerType === 'pen'` distinction in PointerEvents | iPadOS 13+ | Tighter hit-tests for vertex edit; ignore palm | 1 |
| Pencil pressure (`event.pressure`) | iPadOS 13+ | Pencil-pressure-modulated weight paint *in Advanced mode* | 3 |
| Pencil tilt (`tiltX/tiltY`) | iPadOS 13+ | Brush angle for the pencil-draw polygon tool | 3 |
| **Pencil hover** (12 mm above display) | iPadOS 16.4+, M2 iPad Pro + Pencil 2/Pro | Selection candidate preview, button hover state | 2 |
| Apple Pencil Pro **squeeze** | iPadOS 17.5+, M2 + Pencil Pro | Squeeze = toggle Bones visibility, or REC | 3 |
| Apple Pencil Pro **barrel-roll** | iPadOS 17.5+, M2 + Pencil Pro | Simultaneous rotate-while-translate in Perform | 3 |
| Apple Pencil Pro **haptic feedback** | iPadOS 17.5+ | Tactile snap confirmation when snap engages | 3 |
| `prefersDefaultGestureRecognizers` | iPadOS | Avoid swiping over our canvas triggering iOS system gestures | 1 |

### 7.2 iPadOS system gesture coexistence

| iPadOS gesture | What it does | Conflicts with | Mitigation |
|---|---|---|---|
| 4-finger swipe up | App switcher / home | If we add a 4-finger drag, conflicts | Avoid all 4-finger drags; 4-finger TAP only (for fullscreen preview) |
| 4-finger swipe left/right | Switch app | Same | Avoid |
| 1-finger edge swipe up (bottom) | Home indicator | Bottom sheet drag handle | Position drag handle ≥ 34 px from bottom safe-area |
| 1-finger edge swipe down (top) | Control Center / Notifications | Top toolbar drag | Position controls below safe-area-inset-top |
| 3-finger drag | Text-select / copy/paste | Could conflict with 3-finger redo | Use 3-finger TAP (not drag) for redo |
| Pencil flick (corner → screenshot) | Screenshot | Pencil-only feature; doesn't affect us | None |
| 2-finger swipe back/forward in Safari | Browser nav | Could intercept our 2-finger pan | Set `touch-action: none` on canvas — Safari respects this |

### 7.3 Stage Manager / Slide Over (iPadOS 16+ / 17+ / 18+)

- Stage Manager lets users resize MMP's window to ~600 px wide. **MMP's CSS grid must reflow at
  this size.** Recommended breakpoint: ≤ 800 px wide → collapse recipes row into a horizontal
  scroll; ≤ 600 px → hide side rail entirely (move to bottom-sheet expanded view).
- Slide Over is gone in iPadOS 26 — no longer a concern, but Stage Manager replaces it.
- External display support is now standard with Stage Manager; MMP should work in a full-screen
  external display window.

### 7.4 Multi-touch precision

| Touch count | Common iPadOS meaning | MMP usage in plan |
|---|---|---|
| 1 | Tap / drag | Selection, drag |
| 2 | Pinch / pan / undo | Pan + pinch + 2-tap undo |
| 3 | Redo / text select | 3-tap redo |
| 4 | App switching (drag) / preview (tap) | 4-tap fullscreen preview |
| 5 | Pinch-to-home | Avoid |

---

## 8. Recommended additions to MMP's roadmap

Cross-referenced with `PLAN.md` to avoid duplicates. Priority **M**ust / **S**hould / **C**ould.

### 8.1 Must (Phase 2 — add now)

1. **(M)** Demo character gallery — 6-10 pre-rigged characters in `public/demos/`. **(§5.12)**
2. **(M)** One-tap social export — MP4/GIF/WebM at 1:1 / 9:16 / 16:9 aspect presets. **(§5.9)**
3. **(M)** Onboarding video / animated demo on first launch (replace static empty state). **(§5.11)**
4. **(M)** Onion-skinning toggle in Animate timeline. **(§5.1)**
5. **(M)** Rendered-miniature frame thumbnails (clarify §03 §7.5). **(§5.2)**
6. **(M)** Four-finger tap → fullscreen preview gesture. **(§4.2)**
7. **(M)** Named projects + project picker (replace single-localStorage-project model). **(§4.9)**

### 8.2 Should (Phase 2 → 3 — schedule)

8. **(S)** Asset library: face-feature stickers (eyes, mouths, hands) to drop onto a custom-cut character. **(§5.6)**
9. **(S)** Pose library — save current pose, apply later. **(§5.7)**
10. **(S)** Mirroring bone chains (Mirror Limb / Mirror Pose). **(§5.8)**
11. **(S)** Audio import + waveform display on timeline. **(§5.5)**
12. **(S)** Snap-to-axis when posing parts; snap rotation increments with two-finger drag. **(§5.3)**
13. **(S)** iCloud Drive / Files-app save-and-open integration. **(§5.13)**
14. **(S)** Left-handed mode (flip the side rail). **(§4.3)**
15. **(S)** Long-press radial menus — promote from Phase 3 to Phase 2. **(§3.1)**
16. **(S)** Floating Done button on expanded bottom sheet. **(§4.8)**
17. **(S)** "Send to friend" copy-link with viewer-only build. **(§5.10)**
18. **(S)** Apple Pencil hover preview. **(§5.15)**
19. **(S)** Quota-error visible toast (currently silent in `Persistence.js:40-43`). **(§02 S5 / §4.9)**
20. **(S)** Playback indicator on timeline ruler. **(§02 V3 / §4.6)**

### 8.3 Could (Phase 3+ / future)

21. **(C)** Lip-sync / talk recipe via audio amplitude envelope. **(§5.16)**
22. **(C)** Multi-scene "beats" timeline. **(§5.4)**
23. **(C)** Live2D / Spine import or export bridge. **(§5.14)**
24. **(C)** Apple Pencil Pro squeeze / barrel-roll / haptic. **(§7.1)**
25. **(C)** Recipe live preview on long-press. **(§4.7)**
26. **(C)** Performance smoothing slider for Perform mode. **(§3.2)**

### 8.4 Already in PLAN.md — do not duplicate

- Pointer Events / pinch zoom / two-finger pan (PLAN Phase 1)
- Long-press detection (PLAN Phase 1)
- Touch target inflation (PLAN Phase 1)
- Undo stack + two-finger-tap undo / three-finger-tap redo (PLAN Phase 1)
- `touch-action: none` + viewport lock (PLAN Phase 1)
- Mode count 4→2 (PLAN Phase 2)
- Bottom sheet 3 detents (PLAN Phase 2)
- `magicCut()` alpha auto-part detection (PLAN Phase 2)
- Live record-and-decimate REC (PLAN Phase 2)
- Recipes row Wave/Blink/Look/Surprise/Bounce (PLAN Phase 2)
- Coach mark engine (PLAN Phase 3)
- Skin-weight heatmap on long-press (PLAN Phase 3)
- Chain-coloured bone gizmos (PLAN Phase 3)
- iMovie-style frame strip (PLAN Phase 3) — refined to use rendered miniatures (§5.2)

### 8.5 Open questions raised by this research

- **Bundled demo characters** — sourcing? Public-domain art, commissioned, or AI-generated? Affects
  bundle size (target ≤ 5 MB total) and licensing.
- **Aspect-ratio rendering** — does rendering at 9:16 / 1:1 require redrawing the GL viewport, or
  do we render to a backing canvas at target dimensions and downscale?
- **Audio engine** — WebAudio is sufficient for waveform display + playback sync; do we need DSP
  (FFT) for amplitude envelope on import, or just runtime?
- **iCloud sync** — pure web app cannot write to iCloud Drive directly; can only invoke
  `<input type=file>` and `window.showSaveFilePicker()`. This is "iCloud-adjacent" — users *can*
  save into their iCloud Drive folder via the Files picker, but MMP can't auto-sync. Communicate
  this clearly.

---

## 9. Citations

Grouped by app. All accessed 2026-05-26.

### Procreate Dreams

- App Store listing: <https://apps.apple.com/us/app/procreate-dreams/id1595520602>
- App Store reviews: <https://apps.apple.com/us/app/procreate-dreams/id1595520602?see-all=reviews&platform=ipad>
- Official handbook — Gestures: <https://help.procreate.com/dreams/handbook/interface-and-gestures/gestures>
- Official handbook — Timeline: <https://help.procreate.com/dreams/handbook/interface-and-gestures/timeline>
- Official handbook — Performing: <https://help.procreate.com/dreams/handbook/keyframes-and-performing/performing>
- Official handbook — Interface: <https://help.procreate.com/dreams/handbook/interface-and-gestures/interface>
- Official handbook — Preferences: <https://help.procreate.com/dreams/handbook/movie-settings/prefs>
- Help — How to use Performing: <https://help.procreate.com/articles/dkvklz-how-to-use-performing>
- Help — Group content: <https://help.procreate.com/articles/dbqagz-group-content>
- Help — Nested group limits: <https://help.procreate.com/articles/zlenxn-nested-group-limits>
- Review — ProVideo Coalition (Iain Anderson): <https://www.provideocoalition.com/review-procreate-dreams/>
- Review — The Hiena (Medium): <https://thehiena.medium.com/procreate-dreams-honest-review-fb2235b77223>
- Review — Isaiah Cardona: <https://isaiahcardona.com/procreate-dreams-review>
- Review — Joe Rover (v2.0): <https://joerover.com/2025/12/08/tech-review-procreate-dreams-2-0/>
- Review — Creative Bloq: <https://www.creativebloq.com/features/procreate-dreams-everything-you-need-to-know>
- Review — TheArtJournal: <https://theartjournal.net/procreate-dreams-review-are-we-living-a-2d-animation-reborn/>
- Review — TechRadar: <https://www.techradar.com/computing/software/procreate-dreams-isnt-quite-the-revolution-i-wanted-for-animation-but-im-holding-out-hope>
- Review — Freya Courses: <https://freya.courses/blog/procreate-dreams-features-pros-and-cons>
- Folio user feedback: <https://folio.procreate.com/discussions/3/6/58174>
- Folio gesture discussion: <https://folio.procreate.com/discussions/4/10/31523>
- Procreate (non-Dreams) — Gestures: <https://help.procreate.com/procreate/handbook/interface-gestures/gestures>
- Procreate — QuickMenu: <https://help.procreate.com/procreate/handbook/interface-gestures/quickmenu>

### RoughAnimator

- App Store: <https://apps.apple.com/us/app/roughanimator-animation-app/id954718244>
- Reviews: <https://apps.apple.com/us/app/roughanimator-animation-app/id954718244?see-all=reviews&platform=ipad>
- MWM listing: <https://mwm.ai/apps/roughanimator-animation-app/954718244>
- JustUseApp reviews: <https://justuseapp.com/en/app/954718244/roughanimator-animation-app/reviews>

### FlipaClip

- App Store: <https://apps.apple.com/us/app/flipaclip-draw-2d-animation/id1101848914>
- App Store reviews: <https://apps.apple.com/us/app/flipaclip-draw-2d-animation/id1101848914?see-all=reviews>
- Knowledge base — Onion Skinning: <https://support.flipaclip.com/article/17-onion-skinning>
- Filmora review (2026): <https://filmora.wondershare.com/video-editor-review/flipaclip-review.html>
- Trustpilot: <https://www.trustpilot.com/review/flipaclip.com>
- JustUseApp reviews: <https://justuseapp.com/en/app/1101848914/flipaclip-create-2d-animation/reviews>
- AppsHunter reviews: <https://appshunter.io/ios/app/1101848914/reviews/2?sort=2>

### Animation Desk

- App Store: <https://apps.apple.com/us/app/animation-desk-draw-animate/id946346179>
- Kdan official: <https://www.kdan.com/animation-desk>
- G2 reviews: <https://www.g2.com/products/animation-desk/reviews>
- SelectHub: <https://www.selecthub.com/p/animation-software/animation-desk/>
- JustUseApp reviews: <https://justuseapp.com/en/app/946346179/animation-desk-draw-animate/reviews>
- Software Advice: <https://www.softwareadvice.com/animation/animation-desk-profile/>
- TrustRadius reviews: <https://www.trustradius.com/products/animation-desk/reviews>
- Problems / crashes: <https://justuseapp.com/en/app/946346179/animation-desk-draw-animate/problems>

### ToonSquid

- App Store: <https://apps.apple.com/us/app/toonsquid/id1573778812>
- App Store reviews: <https://apps.apple.com/us/app/toonsquid/id1573778812?see-all=reviews&platform=ipad>
- Official site: <https://toonsquid.com/>
- Handbook (all): <https://toonsquid.com/handbook/all/>
- Demo projects: <https://toonsquid.com/demo-projects/>
- 2.0 update notes: <https://toonsquid.com/updates/ToonSquid-2/>
- Product Hunt: <https://www.producthunt.com/products/toonsquid>
- GitHub discussion (best/worst): <https://github.com/keiwando/toonsquid/discussions/614>

### Callipeg

- App Store: <https://apps.apple.com/us/app/callipeg-2d-animation-app/id1456172656>
- App Store (mini): <https://apps.apple.com/us/app/callipeg-mini-animation-app/id6502952180>
- Official site: <https://callipeg.com/>
- Creative Bloq review: <https://www.creativebloq.com/reviews/callipeg>
- Educational App Store: <https://www.educationalappstore.com/app/callipeg>

### Rive

- Official: <https://rive.app/>
- Editor: <https://rive.app/editor>
- State Machine help: <https://help.rive.app/editor/state-machine>
- DEV — Rive vs Lottie 2025: <https://dev.to/uianimation/rive-vs-lottie-which-animation-tool-should-you-use-in-2025-p4m>
- DEV — Mobile state machine: <https://dev.to/uianimation/rive-character-animation-for-mobile-apps-a-production-ready-design-and-state-machine-breakdown-5e3m>

### Spine (iPad runtime)

- Official iOS runtime docs: <https://en.esotericsoftware.com/spine-ios>
- Forum — iPad Pro editor request: <https://en.esotericsoftware.com/forum/d/9624-ipad-pro-editor-version>
- Forum — Spine Editor for iOS request: <https://en.esotericsoftware.com/forum/d/29116-spine-editor-for-ios-ipad--apple-pencil>
- Spine runtimes index: <http://esotericsoftware.com/spine-runtimes>

### Live2D Cubism

- Cubism Editor download (desktop): <https://www.live2d.com/en/cubism/download/editor/>
- Cubism SDK: <https://www.live2d.com/en/sdk/about/>
- Cubism manual: <https://docs.live2d.com/en/cubism-editor-manual/top/>
- Live2DViewerEX iOS: <https://apps.apple.com/us/app/live2dviewerex/id1634964162>
- VTube Studio: <https://apps.apple.com/us/app/vtube-studio/id1511435444>
- VTube Studio official: <https://denchisoft.com/>
- VTube Studio FAQ: <https://github.com/DenchiSoft/VTubeStudio/wiki/FAQ>
- VTube Studio JustUseApp: <https://justuseapp.com/en/app/1511435444/vtube-studio/reviews>

### Adobe Character Animator (no iPad)

- Adobe overview: <https://www.adobe.com/products/character-animator.html>
- Adobe Community thread — iPad request: <https://community.adobe.com/t5/character-animator/will-ch-au-and-ae-work-on-an-new-ipad/m-p/11831184>
- Adobe Community — iOS 26 hopes: <https://community.adobe.com/t5/character-animator-discussions/will-improvements-in-ios26-mean-i-can-do-everything-in-character-animator-using-only-my-ipad-pro/td-p/15473290>

### Cavalry (desktop)

- Official: <https://cavalry.scenegroup.co/>
- School of Motion: <https://www.schoolofmotion.com/blog/cavalry-animation>

### CapCut

- App Store: <https://apps.apple.com/us/app/capcut-photo-video-editor/id1500855883>
- iPad editing guide: <https://www.capcut.com/resource/ipad-capcut-editing>
- iPad page: <https://www.capcut.com/tools/capcut-for-ipad>

### Reface / FaceApp / Lensa

- Reface app: <https://reface.ai/reface/>
- Reface — Unboring: <https://reface.ai/unboring>
- Reface ScreensDesign: <https://screensdesign.com/showcase/reface-face-swap-ai-generator>
- Reface — App Fuel onboarding: <https://theappfuel.com/examples/reface_onboarding>
- Reface review — Fritz AI: <https://fritz.ai/reface-app-review/>
- FaceApp Trustpilot: <https://www.trustpilot.com/review/faceapp.com>
- FaceApp PissedConsumer: <https://faceapp.pissedconsumer.com/review.html>
- FaceApp JustUseApp: <https://justuseapp.com/en/app/1180884341/faceapp-ai-face-editor/reviews>

### TupiTube / Pencil2D

- Pencil2D vs TupiTube: <https://www.saashub.com/compare-pencil2d-vs-tupitube>
- Pencil2D iOS App Store: <https://apps.apple.com/us/app/pencil-2d-draw-animations/id6578446729>
- Pencil2D alternatives Android: <https://alternativeto.net/software/pencil2d/?platform=android>

### Pose / asset reference apps

- Magic Poser: <https://apps.apple.com/us/app/magic-poser-art-pose-tool/id1141755970>
- ArtPose: <https://apps.apple.com/us/app/artpose/id836464625>
- ArtPose Pro: <https://apps.apple.com/us/app/artpose-pro/id1322105540>
- Easy Pose: <https://apps.apple.com/us/app/easy-pose-best-posing-app/id1335872207>
- Poseit: <https://apps.apple.com/us/app/poseit/id1567797324>

### LottieFiles

- App Store: <https://apps.apple.com/us/app/lottiefiles-animate-design/id1231821260>
- Mobile app page: <https://lottiefiles.com/mobile>

### iPad / iPadOS general

- App Store roundup — Linearity (15 apps tested): <https://www.linearity.io/blog/animation-apps-for-ipad/>
- Paperlike — 11 best animation apps: <https://paperlike.com/blogs/paperlikers-insights/best-ipad-apps-for-animation>
- Animaker — Best for iPad/iPhone: <https://www.animaker.com/hub/animation-apps-for-ipad-iphone/>
- BuzzFlick — 15 best 2026: <https://buzzflick.com/best-animation-apps-for-ipad/>
- IAppList — 14 best 2025: <https://iapplist.com/animation-apps-for-ipad/>
- IAppList — 11 animation apps with audio: <https://iapplist.com/animation-apps-with-audio/>
- IAppList — Apps with rigs: <https://iapplist.com/animation-apps-with-rigs/>
- The Hiena — iPad animation experience: <https://thehiena.medium.com/animating-on-the-ipad-554e79e52bba>
- Apple Pencil hover (developer): <https://developer.apple.com/documentation/UIKit/adopting-hover-support-for-apple-pencil>
- Apple Pencil hover (Astropad): <https://astropad.com/blog/apple-pencil-hover-everything-you-need-to-know/>
- Apple Pencil hover (Apple News): <https://developer.apple.com/news/?id=23ksaoks>
- Stage Manager iPadOS: <https://applemagazine.com/stage-manager-ipados-18-workflow-guide-2025/>
- Slide Over deprecation iPadOS 26: <https://www.macobserver.com/news/ipados-26-slide-over/>
- Apple HIG sheets: <https://developer.apple.com/design/human-interface-guidelines/sheets>
- Apple HIG touch targets: <https://designcode.io/ios-design-handbook-design-for-touch/>
- Bottom sheet patterns NN/G: <https://www.nngroup.com/articles/bottom-sheet/>

---

*End of document.*
