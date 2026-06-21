# MMP Implementation Risks — UX, Touch & Discoverability (P051 – P075)

> Risk register for the iPad-first v2 redesign (`PLAN-v2.md`). Covers only **UX / interaction / gesture / discoverability** failure modes. Touch/Safari plumbing is P001-P025 (other doc), engine math is P026-P050, data/export is P076-P100. No code is proposed here — only design-pattern mitigations.

---

## 1. Scope & method

This document inventories the **UX traps** the team will hit while implementing the 2-mode redesign (Parts / Animate), bottom sheet, QuickMenu radial, recipes, Magic Animate, onion skinning, live REC, side rail, and coach marks. It addresses gestures, hit-targets, discoverability, accessibility, performance-perception, and onboarding — exactly the spaces where competing iPad animation apps draw the most App Store rage.

**Source corpus.** Apple Human Interface Guidelines (touch targets, sheets, Apple Pencil hover/double-tap), Material Design 48dp / 9mm rule, NN/g articles on bottom sheets and instructional overlays, App Store and community-forum complaints for Procreate Dreams (hidden-gesture rage), ToonSquid (no left-handed mode, gesture sensitivity), FlipaClip (onion-skin opacity confusion), and academic studies on touch error rates (Parhi/Karlson/Bederson; UX Movement). iPadOS-specific issues sourced from Apple developer forums, WebKit bug tracker, and recent (2024-26) accessibility coverage. Three sister docs were re-read for context: `02-pain-points.md`, `03-redesign-proposal.md`, `05-research-ipad-ux.md`.

**Scope discipline.** Items that belong to other agents (e.g. `passive: true` plumbing, decimation algorithms, IndexedDB quota math) are *referenced* but not re-owned. When a risk is at a domain boundary, the entry calls out which neighbouring risk register is the prime mover.

---

## 2. Severity legend

| Tier | Definition |
|---|---|
| **Blocker** | A first-time iPad user is materially stopped, confused into rage-quit, or excluded from using the product (accessibility). Must be addressed before Phase 2 ships. |
| **High** | Real friction observable in usability tests within the first 60 seconds; reduces task-success rate but doesn't stop everyone. Phase-1 or Phase-2 fix required. |
| **Medium** | Slows the user, causes occasional repeat work, or only hurts a subset (left-handers, color-blind, accessibility users). Phase-2 or Phase-3 fix acceptable. |
| **Low** | Aesthetic / polish / power-user. Defer to Phase 3 or v3. Recorded so it isn't forgotten. |

---

## 3. Problems P051 – P075

### P051 — 500 ms long-press misfires during scroll/drag intent

**Severity:** High
**Phase affected:** 1 (gesture system foundation), 2 (QuickMenu, refine popovers)
**Symptom.** User intends to drag a part or pan the canvas, finger pauses momentarily mid-motion (because their wrist is tired, or because they're aiming), and the QuickMenu radial pops up unexpectedly — interrupting the drag intent.
**Root cause.** The de-facto industry threshold is 500 ms with a movement tolerance window, but the tolerance must be tuned tightly. Multiple UX writers note the 500 ms–2 s range is "typical" but warn that significant movement during the hold should kill the long-press, and that ambiguity between drag-intent and hold-intent is the single hardest gesture disambiguation on touch ([Number Analytics — Mastering Long Press](https://www.numberanalytics.com/blog/ultimate-guide-long-press-gestures-interaction-design)).
**Citations.**
- https://www.numberanalytics.com/blog/ultimate-guide-long-press-gestures-interaction-design
- https://github.com/w3c/pointerevents/issues/178 (web standards discussion of press-hold-drag UX)
**Mitigation.**
- Combine **time + movement gate**: 500 ms hold AND ≤ 8 px movement (already in `02-pain-points.md`'s Phase-1 row). Re-affirm 8 px ceiling for an iPad finger (≈ 0.16 cm at typical DPR).
- Fire a **haptic / visual pre-commit tick** at 300 ms — a small ring grows under the finger so users see the menu *will* open if they keep holding. Lets impatient users abort by lifting.
- Make long-press **idempotent with drag** in Parts mode: if the user moves > 8 px after the menu has spawned, **cancel the menu and treat the gesture as a drag** (avoid the "menu I didn't want stays open" trap).
**Affected areas / panels.** Global gesture dispatcher; Parts mode part-select; QuickMenu radial; long-press refine popover; long-press recipe-preview.

---

### P052 — Two-finger-tap undo vs pinch-start are physically identical at t=0

**Severity:** Blocker
**Phase affected:** 1 (canonical gestures), 2 (every multi-touch interaction)
**Symptom.** User puts two fingers down to pinch-zoom; system fires Undo because the gesture is recognised before they've moved. Conversely: user puts two fingers down to tap-undo; system swallows it as the start of a pinch and the undo never happens.
**Root cause.** Both gestures begin with `touchstart` reporting `touches.length === 2`. They are only distinguishable by *what happens next* (movement vs. release). Procreate Dreams and Procreate handle this by waiting a short window before committing — but reviewers note this introduces perceptible "undo lag" ([Procreate Dreams App Store complaints](https://apps.apple.com/us/app/procreate-dreams/id1595520602?see-all=reviews&platform=ipad)).
**Citations.**
- https://help.procreate.com/articles/tvicQm-undo-and-redo
- https://www.createwithswift.com/navigating-pitfalls-the-dos-and-donts-of-gestural-interfaces/
**Mitigation.**
- **Hold-and-release classifier**: do not commit undo until both fingers have lifted within ≤ 200 ms of touchstart AND moved ≤ 10 px. If movement exceeds 10 px before liftoff, classify as pinch and silently kill the undo candidate.
- Provide a **visible Undo button** in the side rail (per `05-research-ipad-ux.md` §4.2 — Procreate's recent capitulation). Two-finger-tap becomes an accelerator, not the only path.
- **Pre-commit overlay**: at touchstart with 2 fingers, paint a faint "↶ undo" pip near the centroid that fades after 120 ms. If the user pinches, the pip is consumed silently; if they lift, the pip animates into action.
**Affected areas / panels.** Gesture dispatcher; ComposeViewport (zoom centroid); toast surface; side rail (visible Undo button).

---

### P053 — Three-finger-tap redo collides with iOS 16+ system three-finger editing menu

**Severity:** Blocker
**Phase affected:** 1 (gesture system), every mode
**Symptom.** User taps three fingers to redo; iOS Safari pops up its system **Cut / Copy / Paste / Undo** editing-interaction menu instead, or both fire racing. Apple has documented this as a regression that affects games and apps that legitimately consume three-finger gestures.
**Root cause.** Since iOS 16, the system editing-interaction menu is "overzealous" and fires in non-text contexts (Safari, settings, most apps). The fix on native is a private `UIEditingInteractionConfiguration` override — **unavailable to web apps**.
**Citations.**
- https://developer.apple.com/forums/thread/714425
- https://9to5mac.com/2022/09/15/ios-16-bug-three-finger-games/
- https://developer.apple.com/forums/thread/716058 (disabling 3-finger tap in Safari)
**Mitigation.**
- **Demote three-finger-tap from canonical redo**. Use it as an *accelerator only* and document it as such.
- Promote **visible Redo button** on side rail as the canonical path (this matches the Procreate Dreams concession noted in §05).
- If three-finger-tap is kept, register touch listeners with `{ passive: false }` on the canvas surface only (not inputs) and `preventDefault` aggressively to suppress the system menu. Test on iPadOS 17 and 18 specifically.
- In the **Settings → Gestures cheat-sheet** panel, surface a "Three-finger tap is unreliable on iPadOS — use the redo button" warning toast on first time the gesture *misfires* (detect by feeling the system menu open over our canvas).
**Affected areas / panels.** Gesture dispatcher; SideRail (visible Redo); Settings sheet; toast surface.

---

### P054 — Pinch-zoom vs pinch-to-rotate-part collision in Parts mode

**Severity:** High
**Phase affected:** 2 (Parts mode direct manipulation)
**Symptom.** User puts two fingers on a selected part and pinches: was that **zoom the canvas** or **scale the part**? Same gesture, same fingers, different outcome depending on whether the centroid intersects the bounding box of the selection.
**Root cause.** `03-redesign-proposal.md` §3.2 explicitly restricts pinch-to-scale-part to **Parts mode** and uses pinch as canvas-zoom in Animate. But within Parts mode, the same fingers do both — the disambiguation is "is the gesture on a selected part?" which is brittle once parts overlap.
**Citations.**
- https://www.createwithswift.com/navigating-pitfalls-the-dos-and-donts-of-gestural-interfaces/
- https://help.procreate.com/dreams/handbook/interface-and-gestures/gestures
**Mitigation.**
- **One-axis hit test:** at the moment of second-finger-down, snapshot whether *both* fingers are inside the selected part's polygon. If yes → part-scale. If either is outside → canvas-zoom. Never reclassify mid-gesture.
- Visual feedback: as soon as classifier commits, paint either a part-bounding-box outline (part mode) or a centroid crosshair (canvas zoom) so the user sees what they're scaling.
- Provide an **explicit canvas-zoom escape**: two-finger pinch on **empty canvas area** always zooms the canvas, regardless of selection state.
- Document in Settings → Gestures cheat-sheet with two side-by-side diagrams ("pinch on part = scale part; pinch off part = zoom canvas").
**Affected areas / panels.** Parts mode dispatcher; selection halo; gesture cheat-sheet illustration.

---

### P055 — REC mode pointer-event jitter on iPad causes visible lag and noisy recordings

**Severity:** High
**Phase affected:** 2 (live REC button + decimation)
**Symptom.** During live REC, the user drags a bone and the recording captures jittery, stair-stepped angles. On older iPads (pre-M-series) the recorded motion looks "shaky" rather than smooth, and the user perceives input lag > 50 ms — at which point direct manipulation feels unresponsive.
**Root cause.** Safari delivers Pointer Events at 60 Hz max by default (the `Prefer Page Rendering Updates near 60fps` Safari setting is on by default), and throttles to 30 Hz under thermal pressure or Low Power Mode. Combined with single-canvas rendering (no `desynchronized: true` context), the user perceives stair-stepping on diagonal motion. Lag perceptible at > 50 ms is well documented in drawing-app research.
**Citations.**
- https://developer.apple.com/forums/thread/689375 (Mobile Safari pointer-event rate)
- https://nolanlawson.com/2019/08/11/high-performance-input-handling-on-the-web/
- https://popmotion.io/blog/20180104-when-ios-throttles-requestanimationframe/
**Mitigation.**
- This is mostly an engine concern (owned by P026-P050) — but UX has a role: **always show a smoothing slider** on REC (already in `PLAN-v2.md` Phase 2 row), default to **medium (30%)** so naive recordings feel smooth without the user knowing why.
- **Animated "REC dot" pulse rate** should be visibly tied to actual event rate — if the sample rate degrades to 30 Hz, the dot's pulse should drop with it so the user knows recording quality has changed.
- Show a **"Low-power mode active — recording may be choppy"** banner if `navigator.getBattery()` or thermal hints indicate degradation.
**Affected areas / panels.** REC button; bottom-sheet smoothing slider; toast / banner row at canvas top.

---

### P056 — Bottom sheet expanded detent (720 px) does not fit on iPad mini portrait

**Severity:** High
**Phase affected:** 2 (bottom sheet layout)
**Symptom.** iPad mini portrait has a 744 × 1133 px viewport. A 720 px expanded sheet leaves the user 413 px of canvas — and that's before the top toolbar / side rail / safe-area-inset. The character is squashed into a window smaller than the sheet showing controls for it.
**Root cause.** The redesign proposes three detents: 56 / 320 / 720 px. The 720 px target was sized for iPad Pro 12.9" portrait (1366 px). On iPad mini, this leaves the canvas region < 30% of screen.
**Citations.**
- https://www.apple.com/ipad-mini/specs/
- https://screensizechecker.com/devices/ipad-viewport-sizes
- https://www.nngroup.com/articles/bottom-sheet/
**Mitigation.**
- Define detents as **fractions of viewport**, not absolute pixels: 8% / 35% / 65% with floors of (56, 280, 480 px) and ceilings of (80, 380, 720 px). On mini portrait, the "expanded" detent caps at ~ 65% of 1133 = 736 px but ≤ 65% ratio is the binding constraint, so the canvas always retains ≥ 35%.
- **Auto-collapse on mini portrait**: when the device is iPad mini OR viewport short-edge < 800 px, skip the 720 px detent entirely — only 56 / 320 are offered. Inspector contents reflow.
- **Landscape lock recommendation** in onboarding overlay if the device is iPad mini ("MMP works best in landscape on iPad mini" — dismissible).
**Affected areas / panels.** Bottom sheet; Inspector reflow; onboarding overlay.

---

### P057 — Soft keyboard collides with bottom sheet on text input (rename, etc.)

**Severity:** High
**Phase affected:** 1 + 2 (text inputs in bottom sheet)
**Symptom.** User taps "rename" on an animation or part → soft keyboard appears → keyboard pushes the bottom sheet up → the input field the user was editing is now off-screen behind the keyboard, or the sheet is clipped at the top by the side rail / top bar.
**Root cause.** This is a long-known iOS Safari quirk: `100vh` does not reflow when the keyboard appears, and bottom sheets that aren't `UISheetPresentationController`-native must implement avoidance manually. Apple's native sheets auto-grow to accommodate the keyboard; web sheets do not. `02-pain-points.md` flags this as S9 (Phase 1 row) but in the v2 architecture the bottom sheet *is* the surface that takes the keyboard hit.
**Citations.**
- https://composables.com/blog/bottom-sheets-that-just-work
- https://developer.apple.com/videos/play/wwdc2021/10063/ (Customize and resize sheets — keyboard avoidance section)
- https://medium.com/surf-dev/bottomsheet-in-ios-15-uisheetpresentationcontroller-and-its-capabilities-5e913661c9f
**Mitigation.**
- **VisualViewport-driven layout**: subscribe to `window.visualViewport.resize` and reflow the sheet so the focused input stays within `visualViewport.height - 16 px` above the keyboard.
- When the focused input is in the *expanded* detent, **auto-shrink the canvas region** (not the sheet) — the sheet stays at the height the keyboard mandates, but the canvas behind it is letterboxed.
- **Prefer modal text-entry sheets over inline inputs**: a tap on "rename" pushes a small focused modal at the top of the screen with the input + Save/Cancel chips, so the sheet itself stays still. Modal collapses on commit.
**Affected areas / panels.** Bottom sheet; Inspector "rename" rows; Animation list rename; any text field anywhere.

---

### P058 — Side rail auto-hide trigger is undiscoverable

**Severity:** High
**Phase affected:** 2 (side rail)
**Symptom.** Side rail auto-hides after 3 s of inactivity. User now sees a blank canvas edge. They tap the edge — nothing. Swipe in from the edge — collides with iPadOS dock/Slide Over edge gestures. No way to bring the rail back without trial and error.
**Root cause.** "Hidden gestures with no discovery" is the single most-complained-about Procreate Dreams behaviour ([App Store reviews](https://apps.apple.com/us/app/procreate-dreams/id1595520602?see-all=reviews&platform=ipad)). Edge swipes also conflict with iPadOS system gestures (Dock from bottom, Notification Center from top, Slide Over from right edge). Apple's own guidance is to not assume an app owns edge gestures unless the developer registers `preferredScreenEdgesDeferringSystemGestures`.
**Citations.**
- https://useyourloaf.com/blog/avoiding-conflicts-with-system-gestures-at-screen-edges/
- https://apps.apple.com/us/app/procreate-dreams/id1595520602?see-all=reviews&platform=ipad
**Mitigation.**
- **Persistent peek strip**: when the rail hides, leave a 6 px-wide tinted vertical strip visible at the rail's edge. This is a *visual affordance* for "drag me out" without occupying real estate. Strip is touch-targetable at 44 pt despite the 6 px visual (transparent padding).
- **Tap the strip → rail expands**. Swipe in from the strip → also expands. Edge-of-screen swipe is **not** required (avoids iPadOS conflict).
- **First-launch coach mark** specifically for the rail re-summon, pinned to the strip ("Drag here to bring back parts" — fires once on first auto-hide).
- Rail **does not auto-hide on first session** until the user has dismissed it manually once (signals consent that it's hide-able).
**Affected areas / panels.** SideRail component; coach-mark engine; onboarding flow.

---

### P059 — Side rail behaviour breaks under iPadOS Stage Manager window resize

**Severity:** Medium
**Phase affected:** 2 (side rail responsive), 3 (window sizing)
**Symptom.** User runs MMP in Stage Manager and resizes the window to 600 × 500 px. Side rail (60 px) plus bottom sheet plus top bar leaves a canvas of ~ 220 × 380 px. Or worse: the side rail's auto-hide trigger zone overlaps Stage Manager's corner resize handle.
**Root cause.** iPadOS 16+ Stage Manager allows free window resizing (smoother in iPadOS 26 — "no more snapping to specific window sizes"). Bottom-right and bottom-left corners are reserved for the Stage Manager resize handle. Apps that put draggable UI in those corners create a conflict.
**Citations.**
- https://support.apple.com/guide/ipad/move-resize-and-organize-windows-ipad1240f36f/ipados
- https://www.geeky-gadgets.com/ipad-stage-manager-guide-gestures/
**Mitigation.**
- **Avoid placing draggable UI within 24 px of bottom-left and bottom-right corners** (Stage Manager owns these regions for resize). Move the floating action chips and the REC button accordingly — the REC button can be center-bottom rather than corner.
- Below a viewport short-edge threshold of 600 px, **collapse the side rail into a single icon** in the top bar (mode-pill row). Tapping reopens it as a temporary overlay sheet.
- Subscribe to `visualViewport.resize` (Stage Manager fires this on every drag step) and debounce the layout reflow at 100 ms — avoids thrash during a continuous resize drag.
**Affected areas / panels.** SideRail; corner-action chips; REC button positioning; top bar mode pill.

---

### P060 — Coach-mark fatigue: 20 marks back-to-back on first launch

**Severity:** High
**Phase affected:** 3 (coach-mark engine)
**Symptom.** First-time user opens MMP, sees onboarding overlay, dismisses, then is bombarded with consecutive coach marks for: import, pose, Magic Animate, REC, recipes, side rail, QuickMenu, bottom sheet, onion skin, settings. They tap "Got it" five times then start randomly tapping to escape. By the time they actually animate something, every mark has been dismissed.
**Root cause.** NN/g: "Instructional overlays are often nice-to-have and not need-to-have. Users cannot read the hint overlay and use the app at the same time — they're forced to memorize and apply, but short-term memory cannot retain very much information. Focus on a single interaction." Coach-mark fatigue is widely documented in studies of stacked overlays.
**Citations.**
- https://www.nngroup.com/articles/mobile-instructional-overlay/
- https://www.nngroup.com/articles/mobile-app-onboarding/
**Mitigation.**
- **Hard cap: ≤ 3 coach marks per session**. Anything beyond fires only on the user's *next* session.
- **Just-in-time, not eager**: a coach mark fires the *first time the user is in the context where the action is relevant* (e.g. REC mark only fires when the user first enters Animate mode, not on splash).
- **Implicit dismissal counts as "got it"**: if the user performs the action the mark describes, dismiss without making them tap "Got it".
- **One-action focus per mark** (NN/g): never combine "Hold a part for these" with "Drag to translate". Two marks, two contexts, two sessions.
- Default mark schedule: session 1 → import, Magic Animate, REC. Session 2 → recipes, long-press refine. Session 3 → onion skin, advanced settings. All others **discovery-only** (no eager mark).
**Affected areas / panels.** Coach-mark engine; onboarding state machine; per-mark fire rules.

---

### P061 — Coach-mark replay path is itself undiscoverable ("discoverability paradox")

**Severity:** Medium
**Phase affected:** 3 (Settings → "Show me how")
**Symptom.** User has dismissed all coach marks. Later, they realize they don't know how something works. They look around for "help" or "tutorial" — there isn't one in the canvas. The button is in Settings, but the user doesn't know that. They Google MMP help, find nothing (it's a small product), give up.
**Root cause.** Classic discoverability paradox: the affordance for *learning the affordances* must itself be discoverable. Procreate Dreams reviewers complain that even after watching official tutorials, finding settings like Onion Skins and Preferences is non-obvious.
**Citations.**
- https://isaiahcardona.com/procreate-dreams-review
- https://www.macstories.net/stories/procreate-dreams-first-impressions/
- https://www.nngroup.com/articles/mobile-instructional-overlay/
**Mitigation.**
- **Persistent "?" pill** in the top bar (always-visible, 44 pt). Tap it → "Show me how" panel (cheat-sheet + replay tutorial button).
- **Smart re-mark surfacing**: if user hovers over an element they previously dismissed a mark for, and pauses > 3 s, the mark re-appears with a subtle entrance animation (gives a second chance without nagging).
- **Empty-state hint in bottom sheet** when nothing is selected: "Tap ? for help" persistent text.
- Settings → "Show me how" itself reuses the help-pill icon and label, so the user sees the same `?` symbol in two places (settings + top bar) — building visual association.
**Affected areas / panels.** Top bar (`?` pill); Settings sheet; coach-mark replay state.

---

### P062 — QuickMenu radial 500 ms long-press feels sluggish for frequent actions

**Severity:** Medium
**Phase affected:** 2 (QuickMenu)
**Symptom.** User wants to use a recipe (e.g. "wave") several times. Each invocation requires 500 ms hold + radial dispatch + selection — easily 800-1200 ms per action. Compared to a one-tap button, this feels slow for an action the user will perform 20 times in a session.
**Root cause.** Procreate's QuickMenu documentation explicitly acknowledges this and provides a **"touch-drag flick"**: tap, hold, drag in the desired direction, release — bypassing the menu render. But discovering this requires reading the handbook. iPad users who learned QuickMenu only via the radial perceive it as slow.
**Citations.**
- https://help.procreate.com/procreate/handbook/interface-gestures/quickmenu
- https://procreate.com/insight/2020/quickmenu-your-workflow-quick-as-flick
- https://folio.procreate.com/discussions/4/10/51757
**Mitigation.**
- **Implement the flick-bypass**: once the long-press is committed, dragging in the direction of an item and releasing fires that item without showing the menu. After 5 successful flicks, fade a coach-mark in: "You can flick directly. Try it!"
- **Lower invocation threshold for frequent items**: a *second* tap on the same target within 1.5 s skips the long-press and reuses the last QuickMenu selection. (e.g. tap-tap = re-fire last recipe.)
- **Recipes also live on side rail** as one-tap chips (the recipe row from §03 §8). QuickMenu is the contextual accelerator; the rail is the front door. Users who don't discover the radial still get one-tap.
**Affected areas / panels.** QuickMenu radial dispatcher; recipe row; flick-direction state.

---

### P063 — Magic Animate failure when alpha-cut finds 0 parts

**Severity:** Blocker
**Phase affected:** 2 (Magic Animate orchestrator)
**Symptom.** User imports a photo (not a PNG-with-alpha-cutout, but a JPG of a person) and taps Magic Animate. `magicCut()` finds no transparent regions → returns 0 parts → Magic Animate falls through with an empty rig → user sees nothing happen. Or worse: a confusing error toast appears, mentioning "alpha channel" — a phrase the user has no model for.
**Root cause.** This is an AI/automation failure mode. Graceful degradation literature: "Good AI UX doesn't pretend to be certain — it exposes confidence levels, pauses, narrows scope, and backs off when conditions degrade." A blank result with no recovery path is the textbook bad-degradation case.
**Citations.**
- https://www.aiuxdesign.guide/patterns/error-recovery
- https://clearly.design/articles/ai-design-4-designing-for-ai-failures
- https://www.pencilandpaper.io/articles/empty-states
**Mitigation.**
- **Pre-flight check** before running Magic Animate: scan the image's alpha histogram. If > 95% opaque or < 1% transparent, abort the recipe *before* it starts and show a recovery card.
- **Recovery card** (not a toast): "MMP couldn't auto-cut this image. Try:
  - [Pick a demo character →]
  - [Cut parts manually →]
  - [Upload a transparent PNG →]"
  Each button is a one-tap escape with concrete next-step.
- **Confidence labelling on Magic Animate button**: when an image is loaded, the button shows a small green dot (likely to succeed), yellow dot (uncertain), or "✨ Magic Animate (manual)" (will require user input). Sets expectation pre-tap.
- Never silently produce a zero-part rig — that's worse than failing.
**Affected areas / panels.** Magic Animate dispatcher; pre-flight check; recovery card UI; recipe button state.

---

### P064 — Cold-start with no demo character and no image: 30-second dead end

**Severity:** High
**Phase affected:** 1 (onboarding overlay)
**Symptom.** User opens MMP for the first time. Onboarding overlay says "Import an image or pick a demo character". User does neither — they stare. After 30 seconds, the overlay is still there, no nudge, no next step. They close the tab.
**Root cause.** "Cold-start void" is identified in `02-pain-points.md` (D16) and `05-research-ipad-ux.md` (Template Gallery pattern). NN/g onboarding research: "Most onboarding failures happen in the first 20 seconds — if there's no clear next action, the user assumes the app is broken."
**Citations.**
- https://www.nngroup.com/articles/mobile-app-onboarding/
- https://userpilot.com/blog/mobile-onboarding-examples/
- https://contentsquare.com/blog/app-onboarding/
**Mitigation.**
- **Default to a demo character pre-loaded**: ship MMP with one demo character on-screen at first launch. The onboarding overlay highlights it: "This is Pip. Tap Magic Animate to see her move." Removes the "blank canvas paralysis" entirely.
- **30-second nudge**: if no user action by 30 s, a soft pulse fires on the most-likely next action (the demo gallery button if no image is loaded). A second pulse at 60 s with a softer toast: "Try a demo character to see how MMP works".
- **Empty-state CTA carousel**: if the user dismisses the overlay without acting, the canvas itself shows a gentle carousel cycling through the 6-10 demo characters every 4 s — implicit invitation.
**Affected areas / panels.** Onboarding overlay; idle-timer engine; empty-state canvas surface.

---

### P065 — First-time "drag-from-tip" bone creation is undocumented

**Severity:** High
**Phase affected:** 2-3 (Advanced bone tool)
**Symptom.** User wants to add a child bone to a chain (e.g. forearm to upper arm). They tap the upper arm bone — selected. They look for "Add child" button. There isn't one. The intended gesture is "drag from the gold diamond at the bone's tip" — pure tribal knowledge.
**Root cause.** This is `02-pain-points.md` D5 ("Drag from tip — mentioned nowhere in UI"), graduated to v2's "Advanced" surface. Procreate Dreams reviewers cite this class of hidden gesture as the #1 cold-start friction. The bone tip diamond is too small to read as draggable (T17, 14 px tip-snap radius).
**Citations.**
- https://help.procreate.com/dreams/handbook/interface-and-gestures/gestures
- https://www.numberanalytics.com/blog/ultimate-guide-long-press-gestures-interaction-design
**Mitigation.**
- **Affordance scale-up**: gold diamond at bone tip is 18 × 18 px in Advanced, with a 44 pt invisible hit halo. When the user *holds* the bone selection state, the tip diamond gets a subtle "tail" pulse animation — visually "ready to drag from".
- **First-time coach mark**: on the user's first time selecting a bone in the Advanced surface, fire a one-shot coach mark with an animated finger demonstrating the drag.
- **Alternative path**: long-press on the bone → QuickMenu → "+ Child bone" item. Two ways in.
- **Tooltip on the tip diamond**: when the user taps the tip without dragging, a small tooltip says "Drag from here →".
**Affected areas / panels.** Bone tool; bone gizmo render; coach-mark engine; QuickMenu Advanced items.

---

### P066 — Undo-stack granularity for Magic Animate: one action or many?

**Severity:** High
**Phase affected:** 1-2 (undo) + 2 (Magic Animate)
**Symptom.** User runs Magic Animate. Hates the result. Taps Undo. Half the result reverts; tap Undo again, another quarter; tap Undo again, more. They run undo 8 times before the canvas is clean. Or worse: a single Undo only reverts the *last* internal step, leaving the rig half-applied.
**Root cause.** Undo-stack design literature: "Batching groups multiple small changes into one undo step for better UX. Actions should be grouped at the level where the user perceives them as a single logical operation." Magic Animate internally runs `magicCut → applyAutoRig → applyBreathingIdle` — three engine steps the user sees as one action.
**Citations.**
- https://dev.to/isaachagoel/you-dont-know-undoredo-4hol
- https://nshipster.com/nsundomanager/
- https://www.eleken.co/blog-posts/bulk-actions-ux
**Mitigation.**
- **Mark Magic Animate as a single undo group**. The orchestrator pushes one `{ type: 'magic-animate', subSteps: [...] }` entry; Undo reverses *all* subSteps atomically.
- **Toast on undo** is explicit: "Undid: Magic Animate (3 steps)" — so the user knows it was one logical operation.
- Same rule applies to other macro recipes (Wave, Blink, Look-around): one undo entry per recipe invocation.
- Provide **"Undo deeper" only via long-press on Undo button** in Advanced surface — power users can step into the macro to undo individual sub-steps. Casual users never see this affordance.
**Affected areas / panels.** Undo stack engine; Magic Animate orchestrator; toast surface; long-press Undo Advanced.

---

### P067 — Tap on canvas during animation playback: pause? select? do nothing?

**Severity:** Medium
**Phase affected:** 2 (Animate mode playback)
**Symptom.** Animation is looping. User taps a part. What should happen? In a video editor, tap pauses. In a paint app, tap selects. In an animation tool, the answer is unclear and an inconsistent choice will frustrate.
**Root cause.** iPad Apple Music / iPad video player tap-to-show-controls model says tap reveals controls but doesn't pause. iMovie taps to seek but pauses. No universal idiom for an *editable* animation under playback.
**Citations.**
- https://www.dummies.com/article/technology/electronics/tablets-e-readers/ipads/how-to-work-the-ipads-video-controls-181601/
- https://help.procreate.com/dreams/handbook/interface-and-gestures/timeline (Procreate Dreams: scrubbing pauses)
**Mitigation.**
- **Tap on canvas during playback → pause animation and select the tapped part**. Two-action combination; rationale: any edit intent presumes pause. Toast "Paused — editing <part name>" confirms.
- **Tap on empty canvas during playback → pause, no selection**. Clear-canvas tap as a "pause" gesture is consistent with video-editor idiom.
- **REC button or Play button → resume / restart**. No tap inside the canvas resumes — only the Play button does.
- **Locked-Animate mode** (long-press Play → "Lock playback") for users who specifically want to watch without editing: in this mode, taps do nothing. Defaults to off.
**Affected areas / panels.** Animate mode tap dispatcher; playback state; toast surface; Locked-Animate mode toggle.

---

### P068 — Onion-skin clutter obscures live frame

**Severity:** Medium
**Phase affected:** 2 (onion skinning)
**Symptom.** User enables onion skin. Multiple ghost frames overlay the current frame. The character has 8 parts, each drawn with a 30% ghost on ±1 frame. At motion peaks, the ghosts are nearly identical to the live frame; the user can no longer tell which version they're editing.
**Root cause.** FlipaClip user reports: "Onion skins for sketch layers at very light opacities look the same as those for full-opacity lineart layers, making the feature very hard to use." Default opacity must distinguish ghost from live; the count of ghost frames also matters.
**Citations.**
- https://support.flipaclip.com/article/17-onion-skinning
- https://flipaclip.userecho.com/communities/1/topics/1995-onion-skin-ideas
- https://krita-artists.org/t/advice-make-onion-skin-work-on-opaque-image-sequence/7981
**Mitigation.**
- **Default opacity 20% ghost, 100% live** (lower than the PLAN-v2 30% default). Tested by overlaying a hand-drawn character with itself and confirming legibility.
- **Default ghost count: ±1 frame, not ±2 or ±3**. ±1 is the FlipaClip default and matches user expectations.
- **Color-key the ghosts**: previous frame in cool blue tint, next frame in warm orange tint. Same trick FlipaClip uses; reviewers like it.
- **Auto-disable onion skin while scrubbing the timeline**: ghosts only render when playhead is *parked*. Avoids motion-induced visual chaos.
- **Quick toggle in side rail** (44 pt button), not buried in settings — onion skin is a frequent toggle in real workflows.
**Affected areas / panels.** Onion-skin renderer; timeline scrub state; side rail quick toggle.

---

### P069 — Group hierarchy tree: collapse-all default vs deep nesting on small screen

**Severity:** Medium
**Phase affected:** 2 (groups tree in side rail)
**Symptom.** User imports a character with 30 parts grouped into face/body/arms. On iPad mini portrait, the side rail expanded shows a tree 30 rows deep. Scrolling is required; the tree's nesting indentation pushes labels off the right edge.
**Root cause.** `04-research-groups.md` proposes nesting up to 6 deep (Procreate Dreams' nesting precedent). On a 60 px side rail, 6 levels of 12-px indent = 72 px just for indent, before the label. Labels truncate or wrap, making the hierarchy harder to read than a flat list.
**Citations.**
- https://help.procreate.com/dreams/handbook/interface-and-gestures/timeline (Procreate Dreams nested groups)
- https://www.nngroup.com/articles/tree-views/ (NN/g on tree views — implicitly via NN/g body of work)
**Mitigation.**
- **Default collapsed except for the active group** ("breadcrumb auto-expand"). Tapping a group expands it and collapses siblings.
- **Indent step shrinks with depth**: 12 px at level 0-1, 8 px at level 2-3, 4 px at level 4+. Tree never indents more than 32 px total.
- **Group icons replace text at depth 3+**: deeper groups show only the group icon + a count badge. Tap to expand to text.
- **Horizontal scroll on the tree** as a last-resort escape; never truncate labels with no recovery.
- Soft maximum nesting depth: **4 levels** in casual surface, 6 in Advanced. Document the limit.
**Affected areas / panels.** Side rail tree component; group renderer; depth/indent algorithm.

---

### P070 — Drag-into-group fat-finger error

**Severity:** Medium
**Phase affected:** 2 (groups drag-drop)
**Symptom.** User drags a part icon toward a group icon to add it to the group. The group icon is 44 pt tall; adjacent parts above/below are also 44 pt. Finger occludes the target. Drop lands on an adjacent part, not the group — and the system creates a child relationship the user didn't want.
**Root cause.** "Big Fat Finger for Mobile UX": average fingertip 1.6-2 cm wide, larger than a 44 pt target. Adjacent targets at minimum 8 dp spacing (Material Design) is barely enough — drag-drop targets need *more* spacing than tap targets because the finger must release precisely.
**Citations.**
- https://uxmovement.com/mobile/finger-friendly-design-ideal-mobile-touchscreen-target-sizes/
- https://www.smashingmagazine.com/2012/02/finger-friendly-design-ideal-mobile-touchscreen-target-sizes/
- https://www.nngroup.com/articles/touch-target-size/
**Mitigation.**
- **Drop-zone expansion**: when a part is being dragged, group icons inflate to 60 pt height (40% expansion) and other parts shrink slightly. Visual confirms the drop target.
- **Hover-state highlight**: as the dragged item's centroid enters a drop zone, the zone glows in chain-color tint. User sees the commitment *before* releasing.
- **Confirm-on-release with undo**: every drag-drop results in a toast "Moved <part> to <group> · Undo" with a 5-second decay. Reduces the cost of an accidental drop.
- **Drag-handle vs drag-body**: only a dedicated drag-handle (≥ 44 pt, visually distinct) triggers a drag-into-group. Tapping the rest of the row selects without drag-arming.
**Affected areas / panels.** Side rail drag-drop; group-icon drop targets; toast row.

---

### P071 — Chain colors clash for deuteranopia (head=blue, body=green)

**Severity:** Medium
**Phase affected:** 2-3 (chain coloring for bones / parts)
**Symptom.** The plan proposes chain-color-coded bones (head=blue, body=green). For a deuteranope (~6% of males), green looks like a muddy yellow-green and is hard to distinguish from olive, brown, or some greys. Adjacent chains in green and orange may look identical.
**Root cause.** Deuteranopia: difficulty distinguishing reds, greens, and browns; blues and yellows remain distinguishable. Color-blind-safe palettes use blue/orange or blue/red combinations, vary lightness as well as hue, and avoid pure green-vs-red coding.
**Citations.**
- https://davidmathlogic.com/colorblind/
- https://mk.bcgsc.ca/colorblind/palettes.mhtml
- https://www.lyssna.com/blog/color-blind-friendly-palette/
**Mitigation.**
- **Swap green for a high-lightness orange or a desaturated cyan** for the body chain. Recommended palette: head = `#1f77b4` (blue), body = `#ff7f0e` (orange), arms = `#9467bd` (purple), legs = `#8c564b` (brown) — Wong/IBM colorblind-safe palette.
- **Vary lightness in addition to hue**: head chain darker, body chain lighter, etc. Lightness encoding survives all forms of CVD.
- **Use shape or pattern as a secondary channel**: bones in different chains get subtle pattern overlays (solid, dashed, dotted) at low opacity. Pattern-as-redundant-encoding is the WCAG-recommended fallback.
- **Settings → Reduced color** option: replaces palette with high-contrast monochrome + pattern coding. Tested against deuteranopia, protanopia, tritanopia simulators.
**Affected areas / panels.** Bone color palette; chain color constants; Settings → Reduced color toggle; pattern overlay renderer.

---

### P072 — Left-handed mode: bottom-right action chips block view

**Severity:** Medium
**Phase affected:** 3 (left-handed mode toggle)
**Symptom.** Left-hander holds iPad in their right hand, draws with their left. Their hand naturally rests over the bottom-right of the screen — exactly where the redesign places the REC button and corner chips. Their hand occludes both the button and the canvas region they're trying to see.
**Root cause.** ToonSquid reviewers explicitly complain about this. ~10% of users are left-handed. Apple Pencil Pro itself has documented left-hand discomfort. Miro received feature requests for left-handed toolbar position. Adobe Lightroom has a left-handed editing option under App Settings → Input.
**Citations.**
- https://apps.apple.com/us/app/toonsquid/id1573778812?see-all=reviews&platform=ipad
- https://community.miro.com/ideas/ability-to-shift-toolbar-to-the-right-on-ipad-for-left-handed-users-8981
- https://community.adobe.com/t5/lightroom-ecosystem-cloud-based-discussions/lightroom-ipad-pro-left-sided-tool-bar/td-p/14588835
**Mitigation.**
- **Settings → Left-handed mode toggle** (already in PLAN-v2 Phase 3, but worth promoting to Phase 2). When enabled:
  - Side rail moves from left to right.
  - REC button and chips move from bottom-right to bottom-left.
  - QuickMenu radial item order mirrors horizontally.
  - Onion-skin direction tint swaps (left-handers expect "previous" on the right side).
- **Detection nudge**: if accelerometer reports the iPad tilted to suggest holding in right hand (left-handed grip), surface a one-time toast "Looks like you're left-handed — try Left-handed mode in Settings". Dismissible.
- **No automatic toggle** — autodetect is unreliable. Manual opt-in only.
**Affected areas / panels.** Settings sheet; side rail position; corner chip layout; QuickMenu mirror.

---

### P073 — Reduced-motion mode + auto-play breathing idle

**Severity:** High (accessibility blocker for affected users)
**Phase affected:** 2 (breathing idle in Magic Animate)
**Symptom.** User with vestibular disorder enables iOS Reduce Motion. They import a character; Magic Animate auto-applies breathing idle; their character starts breathing on import; they get nauseous and quit.
**Root cause.** WCAG 2.2.2 and 2.3.3 mandate user control over animation. Auto-playing motion > 5 s must provide pause/stop/hide. iPadOS exposes `prefers-reduced-motion` and developers must honor it. NN/g and W3C agree: "The best UX is to not automatically play animations, but to give the user a play button."
**Citations.**
- https://www.w3.org/WAI/WCAG21/Understanding/animation-from-interactions.html
- https://web.dev/learn/accessibility/motion
- https://accessibility.asu.edu/articles/animation
- https://developer.apple.com/help/app-store-connect/manage-app-accessibility/reduced-motion-evaluation-criteria/
**Mitigation.**
- **Honor `prefers-reduced-motion: reduce`**: when set, breathing idle does **not** auto-play on Magic Animate completion. The character settles in rest pose. A Play button appears in the bottom sheet.
- **Settings → "Breathing idle on import" toggle**: tri-state (Auto / Always on / Always off). Default "Auto" maps to `prefers-reduced-motion` and falls back to on.
- **Reduced-motion suppression list**: all auto-play motion (coach-mark pulses, ripple feedback, recipe preview loops, step-attention pulse) is suppressed under reduce-motion. Only user-initiated motion plays.
- **Pause control always available**: even when idle is playing, the user can tap Play/Pause in bottom sheet to stop.
**Affected areas / panels.** Magic Animate orchestrator; breathing idle scheduler; Settings sheet; all auto-play motion sites.

---

### P074 — Recipe parameter knobs: stronger/weaker per recipe?

**Severity:** Medium
**Phase affected:** 2 (recipes + magic animate)
**Symptom.** User runs "Wave" recipe. The wave is too vigorous (or too subtle) for their taste. They want to dial it down. There is no control. They can either accept it or delete and re-run — which doesn't actually change anything. Frustration.
**Root cause.** `05-research-ipad-ux.md` flags this in the Procreate Dreams pattern study: "long-press a recipe chip to preview without applying" — users expect to be able to *tune* the magic before committing. Casual users in particular like preset-with-a-slider models (FaceApp, FlipaClip presets).
**Citations.**
- https://www.macstories.net/stories/procreate-dreams-first-impressions/
- https://docs.flutter.dev/ui/widgets (general "preset + parameter" pattern, used widely)
- https://www.influencers-time.com/haptic-storytelling-boosts-ux-and-conversion-in-mobile-apps/
**Mitigation.**
- **Each recipe ships with three sliders, all defaulted, all hidden by default**: amplitude (0-2x), speed (0.5-2x), variance (0-1). Long-press a recipe chip → bottom sheet exposes sliders. Tap-only → defaults apply.
- **Sliders are live-preview**: dragging the slider re-renders the recipe on the live character within < 100 ms. No commit step.
- **"Reset" button** within the slider tray to restore defaults.
- For Magic Animate specifically: **one slider, "Liveliness" (0-100%)**, in the recovery card. Defaults to 50%. Adjusts breathing amplitude and idle micro-motions linearly.
**Affected areas / panels.** Recipe chip long-press; bottom-sheet slider tray; Magic Animate liveliness slider.

---

### P075 — VoiceOver canvas: entire stage is unreadable to screen readers

**Severity:** Blocker (for blind / low-vision users) / Medium overall
**Phase affected:** 3 (accessibility pass)
**Symptom.** A blind iPad user enables VoiceOver, opens MMP, tries to navigate. Top bar, side rail, and bottom sheet read out their buttons. The **canvas reads as "image" or nothing** — no information about parts, bones, animations, or what's happening when Magic Animate runs.
**Root cause.** Canvas-based apps have no accessibility tree by default. Apple's own guidance for VoiceOver on iPad documents that custom containers must use the Containers rotor and provide accessibility labels. `03-redesign-proposal.md` §10 acknowledges this: "Canvas itself stays inert (no VoiceOver semantics for now — out of scope, but flagged)" — but that disposition isn't viable for App Store accessibility scoring.
**Citations.**
- https://support.apple.com/guide/ipad/use-voiceover-in-apps-ipad3d49fe6f/ipados
- https://www.canva.com/accessibility/
- https://medium.com/@david-auerbach/ios-accessibility-guidelines-best-practices-for-2025-6ed0d256200e
**Mitigation.**
- **Phase-3 accessibility pass**: define a parallel ARIA tree for canvas contents. Each part becomes a focusable element with `role="img"` and `aria-label="head, 3 of 12 parts"`. Each bone gets `aria-label="upper-arm bone, child of body"`.
- **Action narration**: when Magic Animate runs, fire `aria-live="polite"` updates: "Cutting parts… 5 parts found. Adding bones… Done. Wave recipe ready."
- **Keyboard-equivalent operation**: with VoiceOver on, swiping right/left navigates parts; double-tap selects; tap-and-hold reads the description.
- **Accept this is Phase 3**: in Phase 2, the canvas reads "Animation canvas, 5 parts loaded, Magic Animate available" via a single `aria-label` on the canvas wrapper. Don't claim full accessibility until the tree is real.
- Flag in Settings → "VoiceOver support is partial — see help" with link to known limitations.
**Affected areas / panels.** Canvas wrapper; ARIA tree generator; aria-live announcement queue; Settings → Accessibility section.

---

## 4. Gesture conflict matrix

Rows: MMP gestures (with iPad system context). Columns: app contexts. Cell = what fires + risk.

| Gesture | Parts mode | Animate mode | REC mode | Bottom sheet (expanded) | iPadOS system gesture conflict |
|---|---|---|---|---|---|
| **1-finger tap** | Select part / open action sheet on empty | Select bone / pause+select during playback (P067) | Pause REC if armed; otherwise drop a keyframe marker | Select row in inspector | None |
| **1-finger double-tap** | Long-press refine "Edit mesh" shortcut | Toggle physics jiggle on tapped part | Reserved — no action (avoid REC misfire) | n/a | Safari double-tap-to-zoom (requires `touch-action: none` — owned by P001-P025) |
| **1-finger long-press (500 ms)** | QuickMenu radial (refine / physics / delete) | QuickMenu radial (recipe / pin keyframe / physics) | **Disabled** during active recording (avoid menu mid-take) | Long-press row = "rename/duplicate/delete" sheet | iOS text-selection long-press if focused in an input — risk P051 |
| **1-finger drag** | Translate part | Rotate bone live (no record) / drag keyframe in timeline | Same as Animate but recorded | Drag slider knob; if drag starts on sheet handle → resize sheet | Risk: drag in sheet content area can be mistaken for sheet-handle drag (P052-adjacent, see P065 below). Also drag-into-group fat-finger (P070) |
| **2-finger tap** | Undo | Undo | Undo (cannot fire during active recording — see P055) | Undo last sheet edit | Pinch-start ambiguity (P052 — Blocker) |
| **2-finger drag** | Pan canvas | Pan canvas | Pan canvas (REC continues to record bone state, not pan) | n/a — sheet does not pan | None — safe gesture |
| **2-finger pinch** | Scale selected part if both fingers inside part poly; else zoom canvas (P054) | Zoom canvas | Zoom canvas | n/a | Safari pinch-to-zoom-page (requires viewport lock — owned by P001-P025) |
| **2-finger rotate** | Rotate selected part | n/a (use 1-finger drag on bone instead) | n/a | n/a | Conflicts with pinch-zoom classifier (need consistent two-axis detector) |
| **3-finger tap** | Redo | Redo | Redo | Redo | **iOS Cut/Copy/Paste/Undo menu** — Blocker P053 |
| **3-finger swipe** | **Not used** (would trigger iOS system) | **Not used** | **Not used** | **Not used** | iOS text-selection swipe (system reserved) |
| **3-finger drag** | **Not used** | **Not used** | **Not used** | **Not used** | iPadOS 17+ text selection — explicitly avoided per `03-redesign-proposal.md` §3.1 |
| **4-finger tap** | Toggle fullscreen preview | Toggle fullscreen preview | Toggle fullscreen preview | Toggle fullscreen preview | None (system reserved 4-finger swipe-to-switch-app is *swipe*, not tap) |
| **4-finger swipe** | iPadOS app switcher | iPadOS app switcher | iPadOS app switcher (REC continues but app loses focus — risk to recording) | iPadOS app switcher | iOS-owned — cannot override |
| **Edge swipe (any edge)** | Reserved for iPadOS (Dock, Notification Center, Control Center, Slide Over) | Same | Same | Same | iOS-owned, app cannot intercept |
| **Apple Pencil tap** | Same as 1-finger tap, with `pointerType==='pen'` for higher hit-test precision | Same | Same | Same | None |
| **Apple Pencil double-tap (Pencil 2 / Pro)** | **Defer to system** (switch tool / show palette / undo per user setting) | Defer to system | Defer to system | Defer to system | iOS-owned per Apple guidance — risk P078 below (see citations on Apple Pencil settings) |
| **Apple Pencil hover (iPadOS 17+)** | Show part-name tooltip on hovered part (P078-related) | Show bone-name tooltip | Show "REC ready" cursor | Show hovered row's preview | None (Apple-owned but readable to apps) |

**Key conflict risks (Blocker tier):**
1. Two-finger-tap undo vs pinch start (P052).
2. Three-finger-tap redo vs iOS editing menu (P053).
3. Long-press misfire during drag intent (P051).

**High-tier:**
4. Pinch-zoom vs pinch-scale-part disambiguation (P054).
5. Sheet handle drag vs sheet content scroll (P057-adjacent; nested-scroll regression per `iOS 15 dragToDismiss`).

---

## 5. Discoverability map — where users get stuck in v2

```mermaid
stateDiagram-v2
  [*] --> Cold
  Cold --> OverlayShown: open MMP first time
  OverlayShown --> StuckColdStart: 30s no action (P064)
  OverlayShown --> DemoPicked: tap "Pip" demo character
  OverlayShown --> ImagePicked: tap "import image"
  ImagePicked --> StuckAlphaCut: Magic Animate finds 0 parts (P063)
  StuckAlphaCut --> RecoveryCard: card with [demo / manual / new image] paths
  DemoPicked --> MagicAnimateReady: Magic Animate button armed
  MagicAnimateReady --> MagicAnimateRunning: tap Magic Animate
  MagicAnimateRunning --> CharacterAlive: success — breathing idle (or paused if reduce-motion P073)
  CharacterAlive --> StuckCoachOverload: 20 coach marks fire (P060)
  StuckCoachOverload --> DismissAll: rage-tap "got it" repeatedly
  DismissAll --> StuckHelpUnfindable: later, needs help; can't find replay (P061)
  CharacterAlive --> StuckSheetTooBig: iPad mini portrait — sheet covers canvas (P056)
  CharacterAlive --> Animating: tap a recipe / drag a bone
  Animating --> StuckUndoSurprise: two-finger-tap accidentally fires during pinch (P052)
  Animating --> StuckRedoMissing: three-finger-tap pops iOS menu (P053)
  Animating --> StuckLongPressMenu: long-press fires during drag (P051)
  Animating --> StuckPinchAmbiguous: pinch on part — scale or zoom? (P054)
  Animating --> StuckRECJitter: REC produces choppy recording (P055)
  Animating --> StuckMagicUndo: undo Magic Animate reverts one sub-step at a time (P066)
  Animating --> StuckPlaybackTap: tap during playback — what happens? (P067)
  Animating --> StuckOnionClutter: onion skin obscures live frame (P068)
  Animating --> StuckRenameKeyboard: rename animation — keyboard hides input (P057)
  Animating --> StuckSideRailGone: side rail auto-hid, can't summon (P058)
  Animating --> StuckStageManager: window resized, layout broken (P059)
  Animating --> StuckBoneChild: needs child bone, no documented gesture (P065)
  Animating --> StuckRecipeStrength: wave too strong, no knob (P074)
  Animating --> StuckLeftHand: left-handed, REC button under palm (P072)
  Animating --> StuckColorBlind: chain colors indistinguishable (P071)
  Animating --> StuckGroupTree: 30-part tree, depth 6, indent overflow (P069)
  Animating --> StuckGroupDrag: drag-to-group lands on adjacent part (P070)
  Animating --> StuckVoiceOver: VoiceOver user — canvas silent (P075)
  Animating --> [*]: shares to Messages
```

---

## 6. Citations index

### Apple Human Interface Guidelines & Developer Docs
- HIG (root): https://developer.apple.com/design/human-interface-guidelines/
- HIG — Sheets: https://developer.apple.com/design/human-interface-guidelines/sheets
- HIG — Customize and resize sheets (WWDC21): https://developer.apple.com/videos/play/wwdc2021/10063/
- iPad — Move/resize/organize Stage Manager windows: https://support.apple.com/guide/ipad/move-resize-and-organize-windows-ipad1240f36f/ipados
- Pencil hover guide (iPad User Guide): https://support.apple.com/guide/ipad/preview-tools-controls-apple-pencil-hover-ipadfc9d435b/ipados
- Apple Pencil hover developer doc: https://developer.apple.com/documentation/uikit/adopting-hover-support-for-apple-pencil
- VoiceOver in apps on iPad: https://support.apple.com/guide/ipad/use-voiceover-in-apps-ipad3d49fe6f/ipados
- Reduced Motion App Store evaluation: https://developer.apple.com/help/app-store-connect/manage-app-accessibility/reduced-motion-evaluation-criteria/
- iOS 16 three-finger gesture forum thread: https://developer.apple.com/forums/thread/714425
- Disable iOS Safari three-finger tap thread: https://developer.apple.com/forums/thread/716058
- Disable three-finger tap on iPad thread: https://developer.apple.com/forums/thread/121034
- Mobile Safari refresh rate thread: https://developer.apple.com/forums/thread/689375
- 9to5mac on iOS 16 three-finger bug: https://9to5mac.com/2022/09/15/ios-16-bug-three-finger-games/
- iCloud document conflict guide: https://support.apple.com/guide/mac-help/mh40780/mac
- iPad mini specs: https://www.apple.com/ipad-mini/specs/

### Apple Pencil customization
- howtogeek — change double-tap action: https://www.howtogeek.com/659049/how-to-change-the-double-tap-action-on-apple-pencil-for-ipad-pro/
- Apple Pencil double-tap accessibility settings: https://support.apple.com/guide/ipad/adjust-double-tap-squeeze-settings-apple-ipad63913965/ipados
- Astropad — Apple Pencil hover explained: https://astropad.com/blog/apple-pencil-hover-everything-you-need-to-know/

### Procreate / Procreate Dreams
- Procreate Dreams App Store reviews: https://apps.apple.com/us/app/procreate-dreams/id1595520602?see-all=reviews&platform=ipad
- Procreate Dreams handbook — gestures: https://help.procreate.com/dreams/handbook/interface-and-gestures/gestures
- Procreate Dreams handbook — timeline: https://help.procreate.com/dreams/handbook/interface-and-gestures/timeline
- Procreate QuickMenu handbook: https://help.procreate.com/procreate/handbook/interface-gestures/quickmenu
- Procreate QuickMenu insight blog: https://procreate.com/insight/2020/quickmenu-your-workflow-quick-as-flick
- Procreate Undo/Redo article: https://help.procreate.com/articles/tvicQm-undo-and-redo
- Procreate Folio — QuickMenu invocation discussion: https://folio.procreate.com/discussions/4/10/51757
- Isaiah Cardona — Procreate Dreams review: https://isaiahcardona.com/procreate-dreams-review
- MacStories — Procreate Dreams first impressions: https://www.macstories.net/stories/procreate-dreams-first-impressions/

### ToonSquid / FlipaClip / other animation apps
- ToonSquid App Store reviews: https://apps.apple.com/us/app/toonsquid/id1573778812?see-all=reviews&platform=ipad
- ToonSquid handbook — gestures: https://toonsquid.com/handbook/settings/gestures/
- FlipaClip knowledge base — onion skinning: https://support.flipaclip.com/article/17-onion-skinning
- FlipaClip community — onion skin ideas: https://flipaclip.userecho.com/communities/1/topics/1995-onion-skin-ideas
- Krita Artists — onion skin opaque sequences: https://krita-artists.org/t/advice-make-onion-skin-work-on-opaque-image-sequence/7981

### NN/g (Nielsen Norman Group)
- Mobile app onboarding: https://www.nngroup.com/articles/mobile-app-onboarding/
- Instructional overlays / coach marks: https://www.nngroup.com/articles/mobile-instructional-overlay/
- Bottom sheets — definition and UX guidelines: https://www.nngroup.com/articles/bottom-sheet/
- Touch targets: https://www.nngroup.com/articles/touch-target-size/
- Onboarding skip-when-possible video: https://www.nngroup.com/videos/onboarding-skip-it-when-possible/

### Touch target / fat-finger research
- UX Movement — finger-friendly target sizes: https://uxmovement.com/mobile/finger-friendly-design-ideal-mobile-touchscreen-target-sizes/
- Smashing Magazine — Finger-friendly design: https://www.smashingmagazine.com/2012/02/finger-friendly-design-ideal-mobile-touchscreen-target-sizes/
- Material Design — Touch target spec: https://m2.material.io/develop/web/supporting/touch-target
- Material Design — Accessibility: https://m1.material.io/usability/accessibility.html
- Touch target size and spacing: https://theappbusiness.github.io/accessibility-guidelines/guidelines/2.6.1.html
- Android accessibility help — touch targets: https://support.google.com/accessibility/android/answer/7101858
- TestParty — WCAG 2.5.8 minimum target size: https://testparty.ai/blog/wcag-target-size-guide
- LinkedIn — "Big Fat Finger for Mobile UX": https://www.linkedin.com/pulse/big-fat-finger-mobile-ux-mirza-irfan-baig-
- ResearchGate — Effect of edge targets on touch performance: https://www.researchgate.net/publication/300727576_The_Effect_of_Edge_Targets_on_Touch_Performance

### Long-press / gesture design
- Number Analytics — Mastering long-press gestures: https://www.numberanalytics.com/blog/ultimate-guide-long-press-gestures-interaction-design
- Create with Swift — Do's and Don'ts of gestural interfaces: https://www.createwithswift.com/navigating-pitfalls-the-dos-and-donts-of-gestural-interfaces/
- W3C pointer-events touch-action issue 178: https://github.com/w3c/pointerevents/issues/178
- ebf.edu.mx — iOS long-press quick actions: https://ebf.edu.mx/ios-long-press/

### Bottom sheet / keyboard collision
- Composables — Bottom sheets that just work: https://composables.com/blog/bottom-sheets-that-just-work
- Sarunw — Bottom sheet in iOS 15: https://sarunw.com/posts/bottom-sheet-in-ios-15-with-uisheetpresentationcontroller/
- Surf — UISheetPresentationController capabilities: https://medium.com/surf-dev/bottomsheet-in-ios-15-uisheetpresentationcontroller-and-its-capabilities-5e913661c9f
- Tanaschita — Draggable sheet + scroll view: https://tanaschita.com/20240311-draggable-sheet-with-scroll-view/
- iOS 15 drag-to-dismiss regression: https://developer.apple.com/forums/thread/688987
- Flutter Cupertino sheet nested scroll issue: https://github.com/flutter/flutter/issues/161687

### Stage Manager / iPadOS multitasking
- Apple Magazine — iPadOS Stage Manager guide: https://applemagazine.com/stage-manager-ipados-18-workflow-guide-2025/
- Slatepad — iPadOS 26 multitasking: https://slatepad.org/2025/06/17/heres-how-multitasking-works-in-ipados-26/
- Geeky Gadgets — Stage Manager guide: https://www.geeky-gadgets.com/ipad-stage-manager-guide-gestures/
- iPadHelper — Stage Manager productivity: https://www.ipadhelper.com/blog/stage-manager-productivity/
- TechTimes — iPadOS Stage Manager 2026: https://www.techtimes.com/articles/315539/20260330/ipados-stage-manager-unlocks-powerful-multitasking-external-display-support-smart-window.htm
- Use Your Loaf — Edge gesture conflict avoidance: https://useyourloaf.com/blog/avoiding-conflicts-with-system-gestures-at-screen-edges/

### Safari performance / pointer events
- Nolan Lawson — High-performance input handling: https://nolanlawson.com/2019/08/11/high-performance-input-handling-on-the-web/
- Popmotion — When iOS throttles RAF: https://popmotion.io/blog/20180104-when-ios-throttles-requestanimationframe/
- WebKit bug — 120Hz RAF: https://bugs.webkit.org/show_bug.cgi?id=173434
- MacRumors — enable 120Hz Safari: https://www.macrumors.com/how-to/enable-smoother-120hz-browsing-in-safari/

### Reduced motion / accessibility
- W3C — Animation from interactions (2.3.3): https://www.w3.org/WAI/WCAG21/Understanding/animation-from-interactions.html
- web.dev — Animation and motion: https://web.dev/learn/accessibility/motion
- ASU — Animation accessibility: https://accessibility.asu.edu/articles/animation
- Boia — CSS prefers-reduced-motion: https://www.boia.org/blog/what-to-know-about-the-css-prefers-reduced-motion-feature
- Scott O'Hara — Reduced motion auto-playing video: https://www.scottohara.me/note/2019/07/12/reduced-motion-video.html
- Pope Tech — Designing accessible motion: https://blog.pope.tech/2025/12/08/design-accessible-animation-and-movement/
- WWU — Pause/stop/hide animation: https://marcom.wwu.edu/accessibility/guide/pause-stop-hide-animation/
- David Auerbach — iOS Accessibility Guidelines 2025: https://medium.com/@david-auerbach/ios-accessibility-guidelines-best-practices-for-2025-6ed0d256200e
- Canva accessibility hub: https://www.canva.com/accessibility/

### Color blindness / palette
- David Math Logic — Coloring for colorblindness: https://davidmathlogic.com/colorblind/
- Krzywinski — Designing for colorblindness: https://mk.bcgsc.ca/colorblind/palettes.mhtml
- Lyssna — Color-blind-friendly palette: https://www.lyssna.com/blog/color-blind-friendly-palette/
- Venngage — Colorblind-friendly palettes: https://venngage.com/blog/color-blind-friendly-palette/
- Adobe Express — Color accessibility tool: https://color.adobe.com/create/color-accessibility
- European Data Portal — Accessible color palettes: https://data.europa.eu/apps/data-visualisation-guide/accessible-colour-palettes

### Left-handed mode
- Miro community — toolbar shift for left-handers: https://community.miro.com/ideas/ability-to-shift-toolbar-to-the-right-on-ipad-for-left-handed-users-8981
- Adobe Lightroom — left-sided toolbar: https://community.adobe.com/t5/lightroom-ecosystem-cloud-based-discussions/lightroom-ipad-pro-left-sided-tool-bar/td-p/14588835
- MacRumors — Apple Pencil Pro left-hand issues: https://forums.macrumors.com/threads/apple-pencil-pro-left-hand-issues.2429487/

### AI failure / empty states
- AI UX Design Guide — Error recovery: https://www.aiuxdesign.guide/patterns/error-recovery
- Clearly Design — Designing for AI failures: https://clearly.design/articles/ai-design-4-designing-for-ai-failures
- UX Bulletin — UX for degradation: https://www.ux-bulletin.com/ux-for-degradation-graceful-failure-design/
- Pencil & Paper — Empty state UX: https://www.pencilandpaper.io/articles/empty-states
- Raw Studio — Empty / error / onboarding hidden moments: https://raw.studio/blog/empty-states-error-states-onboarding-the-hidden-ux-moments-users-notice/
- LogRocket — Graceful degradation: https://blog.logrocket.com/guide-graceful-degradation-web-development/

### Undo / batch UX
- NSHipster — NSUndoManager: https://nshipster.com/nsundomanager/
- Dev.to — You don't know undo/redo: https://dev.to/isaachagoel/you-dont-know-undoredo-4hol
- Eleken — Bulk action UX guidelines: https://www.eleken.co/blog-posts/bulk-actions-ux
- Stack Interface — Undo/redo with stacks: https://stackinterface.com/how-can-i-use-a-stack-interface-to-manage-undo-redo-functionality-in-my-application/

### Haptic / celebratory feedback
- Influencers-Time — Haptic storytelling boosts UX: https://www.influencers-time.com/haptic-storytelling-boosts-ux-and-conversion-in-mobile-apps/
- Influencers-Time — Haptic feedback future of mobile brand interactions: https://www.influencers-time.com/haptic-feedback-the-future-of-mobile-brand-interactions/
- UXCam — Apps with great onboarding: https://uxcam.com/blog/10-apps-with-great-user-onboarding/
- Userpilot — Mobile onboarding examples: https://userpilot.com/blog/mobile-onboarding-examples/

### Safe area / iPad layout
- CreateWithSwift — Safe Area Inset placement: https://www.createwithswift.com/placing-ui-components-within-the-safe-area-inset/
- Felgo — Cross-platform safe area: https://blog.felgo.com/cross-platform-app-development/notch-developer-guide-ios-android
- Fatbobman — Mastering safe area: https://fatbobman.com/en/posts/safearea/

### iPad viewport / screen sizes
- Screen Size Checker — iPad viewport sizes 2026: https://screensizechecker.com/devices/ipad-viewport-sizes
- WebMobileFirst — iPad mini 6th gen specs: https://www.webmobilefirst.com/en/devices/apple-ipad-mini/
- iOS-Resolution — iPad mini 7th gen: https://www.ios-resolution.com/ipad-mini-7th-gen/
- ScreenshotWhale — iPad screen dimensions: https://screenshotwhale.com/blog/ipad-screen-dimensions-in-pixels

### Onboarding contextual / tutorial replay
- UX Planet — 5 techniques for effective onboarding: https://uxplanet.org/5-techniques-for-effective-user-onboarding-2fb9cc57e923
- Smartlook — 11 ways to improve onboarding: https://www.smartlook.com/blog/mobile-app-onboarding/
- UserGuiding — Onboarding screens explained: https://userguiding.com/blog/onboarding-screens
- Decode.agency — 6 onboarding mistakes to avoid: https://decode.agency/article/mobile-app-onboarding-mistakes/

*End of UX risk register (P051 – P075).*
