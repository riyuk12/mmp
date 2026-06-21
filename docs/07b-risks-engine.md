# 07b — Engine & Algorithm Risks (P026 – P050)

> **Companion to:** `PLAN-v2.md` and the six supporting docs (`01-current-state.md` → `06-extra-ideas.md`).
> **Scope owner:** Engine / algorithm correctness, performance and numerical stability.
> **Sister documents:**
> - `07a-risks-platform.md` (P001–P025) — Safari / WebGL / iPad platform issues
> - `07c-risks-ux.md` (P051–P075) — touch UX / interaction
> - `07d-risks-data.md` (P076–P100) — data / persistence / export / interchange

---

## 1. Scope & method

This document focuses on **algorithmic and numerical risks** that will surface during the Magic Animate (alpha-cut → Auto-Rig → Breathing) implementation and during the broader rig/animate pipeline. It explicitly **does not cover**: Safari WebGL bugs, iPad pointer/touch UX, autosave/serialisation, or export-file format issues — those live in the sister docs.

Research was conducted across six categories:

1. **Library READMEs and source repos** for the two third-party dependencies the engine sits on: `earcut` and `delaunator` (both Mapbox).
2. **SIGGRAPH course notes & papers** on skinning (Jacobson/Deng/Kavan/Lewis 2014 course; Kavan et al. on dual quaternion blending; Kim 2014 on bulging-free DQS).
3. **Industry runtime documentation** — Spine User Guide (weights, curves, dopesheet), Live2D Cubism manual (deformers), Unity 2D IK, Unreal animation layering.
4. **MDN + caniuse** for browser-API behaviour (`decodeAudioData`, `SpeechRecognition`, `WebCodecs`, WebGL precision qualifiers).
5. **GameDev / Gaffer-on-Games / bitsquid** for numerical-integration and matrix-drift folklore.
6. **MMP source itself** (`src/core/Mesh.js`, `Presets.js`, `Skin.js`, `Animation.js`, `BoneHierarchy.js`, `Bone.js`, `IKSolver.js`, `src/modes/AnimateMode.js`, `src/gl/shaders/mesh.vert.glsl`).

Every problem below cites at least one external source plus the lines of MMP source that establish the issue.

---

## 2. Severity legend

| Sev | Meaning | When to fix |
|---|---|---|
| **Blocker** | Magic Animate (or another core flow) cannot reach a correct result on the target input. Defect is visible on the first user attempt. | Before Phase 2 ships |
| **High** | Common inputs (5–25% of plausible users) trigger a visible artefact, crash, or wrong behaviour. Recoverable but embarrassing. | Phase 2 |
| **Medium** | Edge-case inputs trigger artefacts; affected users are advanced / specific creators (e.g. multi-character scenes, very long animations, hair, claws). | Phase 3 |
| **Low** | Latent issue that is mathematically real but unlikely to manifest in shipped projects. Document and revisit later. | Backlog |

---

## 3. Problems P026 – P050

---

### P026 — `magicCut()` falls over when the source has no alpha channel

**Severity:** Blocker
**Phase affected:** Magic Animate alpha-cut step
**Symptom:** A user drags in a JPG screenshot, an iPad Photos export, or anything that's been re-encoded as JPEG — `magicCut()` returns a single rectangular region the size of the image, because alpha is opaque everywhere.
**Root cause:** The Magic Animate flow as planned uses alpha as the segmentation signal (see `PLAN-v2.md` §"Magic Animate"). JPEG and most platform screenshot pipelines flatten alpha to white; a transparency-only approach therefore has no signal to work with. WebP and TIFF can carry alpha but Safari's photo-library exports often don't.
**Citations:**
- WEBP-to-PNG, "Alpha Channel Explained: Practical Tips to Keep Transparent Backgrounds": https://webp-to-png.tools/blog/alpha-channel-transparent-backgrounds/
- SnapBG / remove.bg description of why segmentation models are needed for JPEG: https://www.remove.bg/
**Mitigation (planning level):**
- Detect "no alpha or opaque-only alpha" before invoking `magicCut`. If detected, route the file through a segmentation fallback (ONNX U²-Net / DeepLabV3 in WASM, both shippable to Safari) **or** an explicit "background colour pick" UI before alpha-cut runs.
- Always run `magicCut` on a derived alpha mask, never on the source image directly. The mask is whatever the segmentation step produces.
**Affected files / areas:** Whatever module ends up owning `magicCut()` (planned in `PLAN-v2.md`); image-import code in `src/data/` that decodes blobs.

---

### P027 — Anti-aliased / "watercolour" edges produce sliver regions and matte halos

**Severity:** High
**Phase affected:** Magic Animate alpha-cut step
**Symptom:** Parts come in surrounded by a faint coloured fringe (the famous AA halo) — visible against any non-original background — and `magicCut` may also emit dozens of single-pixel sliver regions along the edge where alpha goes through a 30-50% gradient.
**Root cause:** Anti-aliasing creates partial-alpha pixels along every edge; any contour-extraction routine that thresholds at, e.g., α>0.5 picks up those pixels with their *original-background-tinted* RGB. Photoshop's "Defringe / Remove White Matte" is the industry-standard fix for exactly this artefact.
**Citations:**
- Adobe Helpx, "Remove fringe pixels from selections": https://helpx.adobe.com/photoshop/desktop/make-selections/refine-modify-selections/fringe-pixels-around-a-selection.html
- "Get Rid of Those Pesky Edge Halos in Photoshop", SitePoint: https://www.sitepoint.com/get-rid-of-those-pesky-edge-halos-in-photoshop/
- Xu et al., *Deep Image Matting* (CVPR 2017) — describes alpha matting as the proper formulation: https://arxiv.org/pdf/1703.03872
**Mitigation:**
- After thresholding, run two passes: (1) morphological **open** (erode + dilate at radius 1–2px) to kill slivers, (2) un-multiply the RGB by α (or pre-multiply on import) so the halo's colour collapses.
- Set a minimum-region-area floor (drop polygons with < ~32px² area) before passing to triangulation.
- Long-term: ship an alpha-matting refinement step (trimap from thresholded mask, knn/closed-form matting) rather than hard-thresholding.
**Affected files / areas:** alpha-cut module, `MeshHelper.fromPolygon` (which assumes the polygon is clean and would happily triangulate a slither).

---

### P028 — Overlapping parts in a single image are returned as one region

**Severity:** High
**Phase affected:** Magic Animate alpha-cut → Auto-Rig handoff
**Symptom:** A character with arm-over-torso in the source image becomes a single region. Auto-Rig then can't bind the arm independently from the torso, and the user has to manually cut it. This contradicts the "60-seconds-to-breathing" promise in `PLAN-v2.md`.
**Root cause:** Contour-following on a single alpha mask cannot separate two opaque foreground objects that touch. Real separation requires either layered source (Photoshop layers, separate PSD/PSB layers) or a semantic-segmentation model that knows which parts are which.
**Citations:**
- remove.bg explainer on layered vs flat segmentation: https://www.castofly.com/post/how-does-image-background-removal-work
- Spine's recommended pipeline always assumes pre-separated parts (one image per slot): http://esotericsoftware.com/spine-user-guide
**Mitigation:**
- Encourage users to import layered files (PSD / PSB / multi-layer PNG / Procreate's layered PSD export) — keep the alpha-cut path as a fallback for single-image inputs.
- If only a single image is provided, lower the bar in the demo gallery to characters where parts genuinely don't overlap (chibi T-pose).
- Surface "looks like one big region" detection (region count == 1 after `magicCut`) and offer a "Split with scissors" tap-tool instead of failing silently.
**Affected files / areas:** alpha-cut module, import pipeline, the demo-gallery curation.

---

### P029 — `earcut` doesn't guarantee correctness on self-intersecting / degenerate polygons

**Severity:** High
**Phase affected:** Mesh generation (`MeshHelper.fromPolygon` and `fromPolygonWithDensity`)
**Symptom:** Polygons returned from `magicCut` on noisy alpha edges occasionally have crossing or near-coincident segments. earcut will still return *some* triangulation, but it may overlap, leave gaps, or produce visible holes. Most visibly: chunks of the part disappear during deformation because they were never indexed into a triangle.
**Root cause:** Per the earcut README: *"the algorithm is extended to handle holes, twisted polygons, degeneracies and self-intersections in a way that doesn't guarantee correctness of triangulation, but attempts to always produce acceptable results for practical data."*
**Citations:**
- earcut README (Mapbox): https://github.com/mapbox/earcut
- earcut provides `deviation()` for exactly this verification: same URL, "Geometry validation" section.
**Mitigation:**
- Run `earcut.deviation()` on every freshly generated mesh; if deviation > a small ε (say 1e-3), flag the region as "needs cleanup" and route through a polygon-simplification pass (Visvalingam-Whyatt or RDP at small epsilon) before retrying.
- Pre-simplify polygons from `magicCut` (Visvalingam-Whyatt) so vertices are well-spaced — earcut performs much better on clean inputs.
- Fall back to `libtess.js` (correct but slower) only when earcut deviation is unacceptable.
**Affected files / areas:** `src/core/Mesh.js:14-21` (`fromPolygon`), `:28-38` (`triangulateWithInterior`).

---

### P030 — `fromPolygonWithDensity` produces degenerate sliver triangles near the boundary

**Severity:** High
**Phase affected:** Mesh-density slider (Rig mode, planned tightening per PLAN-v2)
**Symptom:** Mesh wireframe shows long, needle-thin triangles wherever a grid sample landed just inside the polygon edge. Under LBS these triangles flip inside out at moderate joint rotations, producing visible rendering glitches.
**Root cause:** `MeshHelper.fromPolygonWithDensity` (`src/core/Mesh.js:52-123`) generates interior grid points, filters by `pointInPolygon`, then Delaunay-triangulates the union of boundary + interior. The grid-clipping step adds interior points that may be ≪ gridSpacing from a boundary vertex, which is the recipe for sliver triangles. The current "tooClose" guard uses `halfSpacing²` which is not tight enough — and Delaunay triangulation explicitly *maximises the minimum angle* but cannot improve a degenerate point set.
**Citations:**
- Mei & Tipper, *Ear-Clipping Based Algorithms of Generating High-Quality Polygon Triangulation* (2012) — discusses sliver-triangle minimisation strategies: https://arxiv.org/abs/1212.6038
- Mapbox earcut README on degeneracies (above).
**Mitigation:**
- Replace the centroid-inside-polygon filter with a **Constrained Delaunay Triangulation (CDT)**. The boundary becomes a constraint set; this fixes concave shapes correctly and produces interior triangles only on the inside.
- Lloyd-relax (centroidal Voronoi) interior points for 2–3 iterations before triangulation to spread them away from edges.
- Reject triangles whose minimum interior angle is < ~15°.
**Affected files / areas:** `src/core/Mesh.js:52-123`. Note: a planned "mesh density slider" amplifies this defect — denser grid means more boundary-clipped slivers per region.

---

### P031 — Mesh-density-slider quality on concave shapes is fundamentally a CDT problem, not a Delaunay-with-filter problem

**Severity:** Medium
**Phase affected:** Rig mode mesh density slider
**Symptom:** A C-shape, U-shape, or character with a gap between arms produces triangles that **span the concavity** (i.e. fill the C). The current centroid-inside-polygon filter catches *most* of these but misses triangles whose centroid is inside the polygon yet whose *edge* crosses outside. Under deformation, those triangles drag the wrong vertices.
**Root cause:** Plain Delaunay over a boundary point set produces the convex hull's triangulation; filtering by centroid is an approximation that breaks on long thin concave fingers (e.g. a character's spread fingers, antlers, hair strands). Constrained Delaunay Triangulation explicitly forces the polygon boundary into the triangulation as edges; nothing else does.
**Citations:**
- Wikipedia, *Constrained Delaunay triangulation*: https://en.wikipedia.org/wiki/Constrained_Delaunay_triangulation
- GEOS `ConstrainedDelaunayTriangulator` docs (algorithm description): https://libgeos.org/doxygen/classgeos_1_1triangulate_1_1polygon_1_1ConstrainedDelaunayTriangulator.html
**Mitigation:**
- Ship a CDT library (e.g. `cdt2d` or port Shewchuk's Triangle algorithm to JS) and replace the Delaunator+filter pipeline for any region that has a high concavity ratio (perimeter² / area > threshold).
- For low-concavity regions keep the current cheap path.
**Affected files / areas:** `src/core/Mesh.js:52-123`; mesh-density UI in `RigMode.js`.

---

### P032 — `delaunator` is unstable on near-collinear interior point sets

**Severity:** Medium
**Phase affected:** Rig mode, very thin / very flat regions
**Symptom:** For a long thin region (e.g. an arm, sword blade, hair strand) where the grid-clipped interior points all line up along the part's main axis, Delaunator may return an empty triangulation or a triangulation that fails the centroid filter — and the code falls back to `fromPolygon`, which loses density.
**Root cause:** Delaunator README: *"For the degenerated case when all points are collinear, Delaunator returns an empty triangulation where all points are in the hull."* Near-collinear point sets are not crashes but produce numerically unstable Voronoi duals and very-thin triangles.
**Citations:**
- Delaunator README: https://github.com/mapbox/delaunator
- Aichholzer et al., *Delaunay Triangulations of Degenerate Point Sets* (2015): https://arxiv.org/pdf/1510.04608
**Mitigation:**
- Detect the collinear case (PCA on the point set; if the smaller eigenvalue ≪ larger, it's degenerate) and inject a few additional jittered interior points to break collinearity, or switch to a thin-region-specific mesh template (zigzag strip).
- Keep the existing "fallback to plain earcut" safety net (`Mesh.js:118-121`).
**Affected files / areas:** `src/core/Mesh.js:102-114`.

---

### P033 — LBS candy-wrapper and volume loss at extreme joint rotations

**Severity:** High
**Phase affected:** Animate mode — any rotation > ~60° on a bone with weighted vertices
**Symptom:** When a torso/arm/leg rotates significantly, vertices near the joint collapse toward the rotation axis — the "candy-wrapper" pinch. Even at moderate rotation, the part loses volume (gets thinner).
**Root cause:** Both the CPU LBS path (`AnimateMode._applyLBS`, `src/modes/AnimateMode.js:113-168`) and the GPU path (`src/gl/shaders/mesh.vert.glsl:17-31`) implement classical linear blend skinning: `Σ wᵢ · (Mᵢ · v)`. Because matrices are linearly blended in 9D, the blended transform's rotational part loses unit-norm and shrinks — this is the textbook LBS artefact.
**Citations:**
- Kavan et al. "*Geometric Skinning with Approximate Dual Quaternion Blending*" (TOG 2008): https://dl.acm.org/doi/10.1145/1409625.1409627
- SIGGRAPH 2014 course "*Skinning: Real-time Shape Deformation*" (Jacobson/Deng/Kavan/Lewis): https://skinning.org/direct-methods.pdf
- Bulging-free DQS (Kim 2014): https://onlinelibrary.wiley.com/doi/abs/10.1002/cav.1604
**Mitigation:**
- For the iPad-first scope, **limit per-bone rotation range** in the inspector (clamp ±~75°) — most cartoon flows don't need wider, and the breathing recipe doesn't go close.
- Plan an opt-in **Dual Quaternion Skinning** path for Phase 3 (one mat2x4 per bone, blend, normalise, convert back). DQS removes candy-wrapper but introduces joint-bulging; document the trade-off.
- Optional: ship a "Stretchy Bone" recipe that compensates by counter-scaling — cheaper than DQS for 2D.
**Affected files / areas:** `src/modes/AnimateMode.js:140-156`, `src/gl/shaders/mesh.vert.glsl:20-25`, `src/core/BoneHierarchy.js:77-95` (palette).

---

### P034 — 64-bone palette ceiling in the vertex shader

**Severity:** High
**Phase affected:** Multi-character scenes; rigs with detailed faces or hair
**Symptom:** When a project crosses 64 bones (a humanoid + face rig + hair strands + a second character), bones with index ≥ 64 are silently mapped to identity by `buildSkinPalette` (`src/core/BoneHierarchy.js:85`: `if (idx >= 64) continue;`). Vertices weighted to those bones snap to rest position. The result looks like "pieces of the character don't animate."
**Root cause:** Hard-coded `uniform mat3 u_bones[64]` in `src/gl/shaders/mesh.vert.glsl:11`. A `mat3` in std140 occupies 3 × vec4 slots (vec3-padded-to-vec4). WebGL2 guarantees only **MAX_VERTEX_UNIFORM_VECTORS ≥ 256**, so even doubling to 128 leaves headroom — but the shader as written caps at 64 regardless.
**Citations:**
- WebGL Fundamentals, "Cross Platform Issues" (uniform packing rules): https://webglfundamentals.org/webgl/lessons/webgl-cross-platform-issues.html
- Khronos forum, "Max uniform matrix array size": https://community.khronos.org/t/max-uniform-matrix-array-size/56173
- MDN, *WebGL best practices* (uniform vector limits): https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices
**Mitigation:**
- Switch from `uniform mat3[]` to a **bone palette texture** (RGBA32F, 3 texels per bone). This raises the practical bone ceiling into the thousands and is the standard for production skinning runtimes.
- In the interim, runtime check `bones.length` against the palette size and warn the user at 60 bones; refuse autorig past 64.
- Multi-character scenes should split into one VAO + draw call per character so each draw has its own < 64-bone palette.
**Affected files / areas:** `src/gl/shaders/mesh.vert.glsl:11`, `src/core/BoneHierarchy.js:77-95`.

---

### P035 — 4-bone-influences-per-vertex limit silently truncates higher-fan-in vertices

**Severity:** Medium
**Phase affected:** Skin painting / Auto-Bind
**Symptom:** A vertex on which the user paints a 5th bone weight loses its oldest influence (`influences.shift()`, `src/core/Skin.js:24`). Without warning, that earlier bone's influence vanishes. After Auto-Bind followed by manual paint, the user may not realise a bone they expected to drive a vertex no longer does.
**Root cause:** The shader interface uses `vec4 a_boneIndices`/`vec4 a_boneWeights`, which is the SIGGRAPH-standard 4-bones-per-vertex contract. The cap is enforced silently in JS.
**Citations:**
- WebGL Fundamentals, *WebGL Skinning* (4-influence convention): https://webglfundamentals.org/webgl/lessons/webgl-skinning.html
- Blender T31919, *"Limit the number of bone deform weights per vertex"*: https://developer.blender.org/T31919
- Unity `BoneWeight` (4 influences): https://docs.unity3d.com/ScriptReference/BoneWeight.html
**Mitigation:**
- Document the 4-bone limit in the inspector; when a 5th is added, surface a UI affordance asking which existing bone to drop (don't `shift()` silently).
- Better behaviour: when over 4, drop the **smallest-weight** influence, not the oldest. Oldest is a stack accident, not a semantic choice.
- Optional: Spine's runtime supports any number via fallback to CPU skinning; consider for advanced mode.
**Affected files / areas:** `src/core/Skin.js:13-29`.

---

### P036 — `SkinHelper.setWeight()` drops the OLDEST influence on overflow — almost certainly a bug

**Severity:** Medium
**Phase affected:** Skin painting
**Symptom:** Bound up with P035. Painting heavy weights on a vertex that already has 4 small ones causes one of the small ones to be lost — which is fine — but the *oldest* one is dropped, regardless of weight. If the bone the user wants to keep happens to be the oldest binding, it disappears.
**Root cause:** `src/core/Skin.js:24` — `if (influences.length > 4) influences.shift();`. Shift removes index 0 (oldest insertion).
**Citations:**
- Same as P035; specifically IMVU "Skin weighting limit": https://create.imvu.com/articles/classic/skin-weighting-limit/
**Mitigation:**
- Replace `shift()` with a `sort by weight asc → drop[0]` step **after** the new weight is added (the new weight competes fairly).
- Add a unit test that pins this behaviour so future refactors don't reintroduce drop-oldest.
**Affected files / areas:** `src/core/Skin.js:24` (one-line change but documented here as a planning risk because it requires a behaviour decision).

---

### P037 — Auto-Rig's `hipsY` heuristic fails for non-humanoid and sideways characters

**Severity:** High
**Phase affected:** Magic Animate / Auto-Rig
**Symptom:** A dog, fish, snake, octopus, abstract creature, or human lying down gets a humanoid hips→torso→neck→head skeleton stacked vertically in the centre of its bounding box. The breathing recipe then puffs the chest of a fish.
**Root cause:** `applyAutoRig()` (`src/core/Presets.js:45-115`) hard-codes a vertical humanoid layout: `hipsY = b.maxY - h * 0.02`, segment lengths as fractions of bbox height, all parented up the Y axis. There is no detection of orientation, no detection of body plan.
**Citations:**
- Pose-estimation–driven auto-rig research (Pandey et al.; Mounika V.'s sketch-rigging dataset): https://github.com/mounika-v/Rigging-sketches-for-2D-character-animation
- "Widget-based automated rigging of bipedal character": https://www.academia.edu/4557640/Widget_based_automated_rigging_of_bipedal_character_with_custom_manipulators
**Mitigation:**
- Ship multiple **rig templates** ("Person", "Quadruped", "Fish", "Spine-only", "Blob") and have the demo gallery (per `05-research-ipad-ux.md`) include a non-humanoid template the user can pick from.
- Run a simple **PCA on the silhouette** to detect orientation (vertical / horizontal / diagonal) and rotate the humanoid template accordingly.
- Long-term: ship a pose-estimation model (MediaPipe Pose, BlazePose) for humanoids and use its keypoint output to seed the bones.
**Affected files / areas:** `src/core/Presets.js:45-115`.

---

### P038 — Auto-Bind's perpendicular-damping factor (0.15) is a magic number that mis-bins narrow regions

**Severity:** Medium
**Phase affected:** Auto-Bind (Magic Animate)
**Symptom:** A wide region (body/shirt) — what the comment in `Presets.js` was tuned for — binds well. A *narrow* region (an arm, a sword, a long hair strand) ends up nearly-uniformly bound across multiple bones because perpendicular distance is irrelevant when the region is thinner than any segment of bone. Conversely, a *very wide and short* region (a hat, a cape) can over-weight to the wrong bone because along-bone distance dominates.
**Root cause:** `effDist = alongBone + 0.15 * perpDist` in `autoBindAll()` (`src/core/Presets.js:174-178`). The 0.15 is a hand-tuned constant. The right factor is shape-dependent: for narrow regions you want perp weighted *higher* so the vertex picks its own closest bone-axis; for wide regions you want the current behaviour.
**Citations:**
- Spine User Guide *"Weights view"*: http://esotericsoftware.com/spine-weights — describes heat-diffusion-style auto-binding as the production-standard alternative.
- Baran & Popović, *"Automatic Rigging and Animation of 3D Characters"* (SIGGRAPH 2007) — heat-diffusion weights paper: https://people.csail.mit.edu/ibaran/papers/2007-SIGGRAPH-Pinocchio.pdf
**Mitigation:**
- Replace the inverse-distance heuristic with **bounded biharmonic weights** or **heat-diffusion weights** computed on the mesh (Jacobson et al. 2011). Both are SIGGRAPH-standard for auto-binding and are O(V) once factorised.
- As a cheaper interim: pick the damping factor adaptively per region from its aspect ratio.
**Affected files / areas:** `src/core/Presets.js:164-198`.

---

### P039 — 2-bone IK only — no spine, no fingers, no pole target

**Severity:** Medium
**Phase affected:** Animate mode for any chain longer than 3 bones
**Symptom:** Users can drag a hand or foot, but cannot IK-drive a spine bend, a tail, or a finger curl. There is also no "pole target" — the elbow flips between two solutions depending on `ikBendDir` ±1 with no smooth control.
**Root cause:** `solve2BoneIK()` (`src/core/IKSolver.js:16-90`) is a law-of-cosines closed-form solver that takes exactly two segments. Longer chains require iterative solvers (FABRIK or CCD); pole targets need explicit pole-vector input.
**Citations:**
- MoCapOnline, *Inverse Kinematics in Games Guide* — FABRIK/CCD comparison: https://mocaponline.com/blogs/mocap-news/inverse-kinematics-games-guide
- Aristidou & Lasenby, *"FABRIK: A Fast, Iterative Solver for the Inverse Kinematics Problem"* (Graphical Models, 2011) — canonical FABRIK paper: https://www.sciencedirect.com/science/article/abs/pii/S1524070311000178
- Unity 2D IK documentation (notes 2-bone and FABRIK side-by-side): https://docs.unity3d.com/Packages/com.unity.2d.animation@10.2/manual/2DIK.html
**Mitigation:**
- Plan a **FABRIK solver** in Phase 3 for chains of arbitrary length; pole-target is a free input (`hint` direction) for FABRIK that the 2-bone path doesn't need.
- For Phase 2, document the 2-bone limitation in the IK UI; surface it as "Pin foot / hand" not "IK chain."
**Affected files / areas:** `src/core/IKSolver.js`; future `FabrikSolver.js`.

---

### P040 — IK target placed inside the chain causes a degenerate solve

**Severity:** Low
**Phase affected:** Animate mode IK
**Symptom:** If a user moves the IK target bone inside the IK chain (e.g., parents it to the upper-arm), the solver tries to drive the chain *to its own position*, oscillates, or solves to a degenerate near-zero distance. The current early-return at `dist < 0.001` (`src/core/IKSolver.js:34`) prevents NaN but the bone freezes in place.
**Root cause:** No graph-level check that `ikTargetBoneId` is not in the ancestor chain of `effectorNode`. Two-bone IK assumes the target is an independent free bone.
**Citations:**
- Unity 2D IK docs (target must be outside chain): https://docs.unity3d.com/Packages/com.unity.2d.animation@10.2/manual/2DIK.html
- GameDev forum, "More than 2 influence bones on one vertex" (similar graph-validity discussion): https://gamedev.net/forums/topic/685004-more-than-2-influence-bones-on-one-vertex/
**Mitigation:**
- Validate at assignment time: walking up from effector to root, refuse if `ikTargetBoneId` appears.
- Also refuse if the target is a child of the effector (creates an evaluation cycle).
**Affected files / areas:** `src/core/IKSolver.js:16-34`; assignment UI in `RigMode.js`.

---

### P041 — `lerpAngle` rotates by short-path only; cannot express > π wrap in a single keyframe

**Severity:** Medium
**Phase affected:** Animate mode — spins, flips, multi-rotation animations
**Symptom:** If a user keyframes rotation at 0 then at 3π (an arm spins 1½ turns), playback shows the arm rotating only π radians (the short way). Anything wrapping past ±π gets snapped back.
**Root cause:** `AnimHelper.lerpAngle` (`src/core/Animation.js:46-49`) normalises the difference into (−π, π] before interpolating. This is the textbook "shortest-arc" behaviour and is correct for *poses* but wrong for *spins*.
**Citations:**
- KhronosGroup glTF Issue #2073, *"Animation sampler `LINEAR` rotation interpolation, SLERP and the shortest path"*: https://github.com/KhronosGroup/glTF/issues/2073
- Wikipedia, *Slerp*, on the double-covering shortest-path issue: https://en.wikipedia.org/wiki/Slerp
**Mitigation:**
- Store rotation values as **signed accumulators** (let users key `3π` directly) and skip the short-path normalisation when both keyframes are explicit. Only short-path when the diff > π is *not* user-intended (e.g., wrap from 359°→1°).
- Alternative: ship a "Spin" easing/track property that explicitly wraps multiple turns.
**Affected files / areas:** `src/core/Animation.js:46-49`.

---

### P042 — Easing curves limited to 6 named functions; no per-keyframe cubic Bezier handles

**Severity:** Medium
**Phase affected:** Animate mode polish
**Symptom:** Users coming from After Effects, Spine, or Procreate Dreams expect to drag Bezier handles in the graph view. MMP exposes only `{linear, easeIn, easeOut, easeInOut, sineInOut, stepped}`.
**Root cause:** `EASINGS` table (`src/core/Animation.js:5-13`) is a fixed dictionary; track keyframes carry a string `easing` not handle coordinates.
**Citations:**
- Spine User Guide, *"Graph"* (Bezier interpolation, `[cx1, cy1, cx2, cy2]` per-key): http://esotericsoftware.com/spine-graph
- MDN, `cubic-bezier()`: https://developer.mozilla.org/en-US/docs/Web/CSS/easing-function/cubic-bezier
**Mitigation:**
- Extend the keyframe schema to allow `easing: 'bezier', handles: [x1, y1, x2, y2]` in addition to the named string. Evaluate Bezier in `AnimHelper.evaluate` via the same trick browsers use (Newton solve for t given x).
- Add a graph view (per `05-research-ipad-ux.md`) once the data model supports it.
**Affected files / areas:** `src/core/Animation.js:5-13, 36-44`; schema for keyframe in `src/data/schema.js`.

---

### P043 — Live record-and-decimate has no algorithm chosen yet; epsilon is the make-or-break parameter

**Severity:** High
**Phase affected:** Perform mode (Procreate-Dreams-style live REC, per `05-research-ipad-ux.md`)
**Symptom:** Without decimation, REC produces 60 keyframes/second — file size explodes and graph view becomes unusable. With aggressive decimation, the user's nuance is lost.
**Root cause:** No decimation pass exists in the codebase yet; the planning doc lists "smoothing slider" but doesn't pin an algorithm. The two industry-standard choices are very different in character:
- **Ramer-Douglas-Peucker** (perpendicular distance from chord) — keeps inflection points well; slow on long tracks (O(n log n)).
- **Reumann-Witkam** (running-line perpendicular distance) — O(n), favours straight-line preservation; can miss sharp turns.
**Citations:**
- Wikipedia, *Ramer-Douglas-Peucker algorithm*: https://en.wikipedia.org/wiki/Ramer%E2%80%93Douglas%E2%80%93Peucker_algorithm
- psimpl, *Reumann-Witkam simplification* (algorithm + epsilon discussion): https://psimpl.sourceforge.net/reumann-witkam.html
- Fleischmann, *Line simplification algorithms* (comparison): https://martinfleischmann.net/line-simplification-algorithms/
**Mitigation:**
- Choose **RDP** for record decimation (better inflection preservation matters more than CPU cost for ~1000-sample tracks).
- Expose epsilon as the "smoothing" slider in physical units (e.g., "smooth to within 2px of original"), not as a 0–100 abstract number.
- Run decimation per-property (x, y, rotation) — they have different natural scales.
**Affected files / areas:** Future `RecordMode` decimation step; data-model impact on `Animation.js` keyframe density.

---

### P044 — Onion-skin rendering cost is N × per-frame deformation on iPad GPU

**Severity:** Medium
**Phase affected:** Animate mode onion-skin toggle (per `05-research-ipad-ux.md`, Phase 2)
**Symptom:** Toggling onion-skin shows ghost frames at −1 / +1 / ±2 / ±3. Each requires running CPU LBS for the *whole rig* at that time and rendering it. On a 1000-vertex rig with 4 onion frames, that's 5× the per-frame cost. iPad mini and older iPads drop frames.
**Root cause:** `AnimateMode._applyLBS` is per-frame and per-vertex (`src/modes/AnimateMode.js:113-168`). It doesn't cache. Adding N ghost frames multiplies the work N+1 times.
**Citations:**
- Houdini *Using Onion Skinning*, performance note: https://www.sidefx.com/docs/houdini/character/object_level/onionskinning.html
- Blender *Onion Skinning* in viewport — "Show only active object onion skinning" recommendation: https://irendering.net/discovering-onion-skinning-in-animation-in-blender-4-2/
**Mitigation:**
- Render onion frames into a **persistent offscreen FBO** at half-resolution; only re-render the offscreen when the user edits a keyframe or scrubs the timeline, not on every frame.
- Default to ±1 frame, not ±3.
- Restrict onion-skinning to the selected character only in multi-character scenes.
**Affected files / areas:** Future onion-skin module; `src/modes/AnimateMode.js` rendering loop.

---

### P045 — Group + bone transform composition order is undefined; the bug is latent

**Severity:** High
**Phase affected:** Group/hierarchy work (per `04-research-groups.md`)
**Symptom:** Once groups land, a region with both `groupId` and a non-null `parentBoneId` has *two* transform parents — its group's localTransform and the bone's worldMatrix. If composition order is not pinned, the same project produces different final positions depending on which path renders it.
**Root cause:** The current code only multiplies `compositeTransform → world` (`src/ui/ComposeRenderer`) and `bone.worldMatrix` is treated as a separate channel (`_applyLBS` vs `_applyRigidParenting`, `src/modes/AnimateMode.js:113-198`). The plan in `04-research-groups.md` adds `group.localTransform` as a third channel; the document does **not** specify the multiplication order.
**Citations:**
- Microsoft, *Why Transformation Order Is Significant*: https://learn.microsoft.com/en-us/dotnet/desktop/winforms/advanced/why-transformation-order-is-significant
- Live2D *Deformer Hierarchy*: https://r3dhummingbird.gitbook.io/live2d-cubism-cookbook/modeling-and-rigging/deformer-hierarchy
**Mitigation:**
- Pin the rule **in the schema doc**, in one sentence: `world = groupChain × boneChain × compositeTransform × localVertex`. Whatever you pick, write it down and gate the PR on it.
- Write a tiny regression suite (deterministic CVP values for a known input) so the order can't drift in future refactors.
**Affected files / areas:** `src/data/schema.js`, `src/core/BoneHierarchy.js`, `src/modes/AnimateMode.js:113-198`, `src/ui/ComposeRenderer.js`.

---

### P046 — Group bind invalidation: moving a region between groups should reweight, but per-vertex weights stay

**Severity:** Medium
**Phase affected:** Group/hierarchy work
**Symptom:** A region painted with weights against a bone, then moved into a group whose `parentBoneId` is a different bone, retains the old per-vertex weights. The region now follows two bones simultaneously and visibly stretches between them.
**Root cause:** Per-vertex weights are stored on the skin (`project.skin.regionBindings[regionId][vertexId]`) and reference bone IDs directly (`src/core/Skin.js`). The group→bone latch (`group.parentBoneId`, per `04-research-groups.md`) is independent. Nothing reconciles them when a region's group changes.
**Citations:**
- Live2D *About Deformers* (which keeps deformer parents and ArtMesh weights independent — and documents the workflow gotchas): https://docs.live2d.com/en/cubism-editor-manual/deformer/
- Spine User Guide on the Skin / Slot duality (their solution): http://esotericsoftware.com/spine-skins
**Mitigation:**
- On `region.groupId` change, surface a dialog: "Keep current bone weights / Re-bind to new group's parent bone / Clear weights."
- Auto-strip orphaned weights (where `boneId` no longer exists in the project) on every project load.
**Affected files / areas:** `src/data/schema.js` (region.groupId), group-move actions in `LayoutMode.js` or new GroupMode.

---

### P047 — Mirror autorig has no symmetry-plane detection and no bone-name parity

**Severity:** Medium
**Phase affected:** Mirror autorig (the bottleneck called out in `06-extra-ideas.md`)
**Symptom:** Mirror operation either does nothing (no bones have `.L`/`.R` suffixes — current autorig names them `hips/torso/neck/head` only), or mirrors all bones rather than the matched-pair subset.
**Root cause:** `applyAutoRig()` produces bones named `hips`, `torso`, `neck`, `head` with no L/R parity (`src/core/Presets.js:74-103`). Without a naming convention or geometric matching, the mirror operation has no notion of "the left counterpart of this bone."
**Citations:**
- Blender Manual, *Naming Conventions* (left/right separator rules): https://docs.blender.org/manual/en/2.90/animation/armatures/bones/editing/naming.html
- Auto-Rig Pro on naming + mirror: https://www.lucky3d.fr/auto-rig-pro/doc/auto_rig.html
**Mitigation:**
- Adopt Blender's L/R suffix convention from day one in any auto-rig that creates limbs (arms, legs, etc). Today's hips/torso/neck/head are all axial bones so the issue surfaces only when limbs are added.
- For mirror: pair bones by name when possible (`*_L` ↔ `*_R`), fall back to nearest-pair-across-vertical-axis matching.
- Document the symmetry plane as **vertical only** for v1; horizontal mirror (lying-down characters) is a stretch goal.
**Affected files / areas:** `src/core/Presets.js:74-103`; future MirrorRig operation.

---

### P048 — Spring physics (if introduced for hair / cape) needs semi-implicit Euler, not explicit Euler

**Severity:** Medium
**Phase affected:** Future "secondary motion / springs" feature (in `06-extra-ideas.md` backlog)
**Symptom:** A spring-driven cape or hair strand jitters or explodes when the user changes the frame-rate (e.g., when Safari throttles the tab to 30fps in the background), or even oscillates without damping bound.
**Root cause:** Spring systems are stiff. Explicit (forward) Euler is unconditionally unstable for stiff systems regardless of how small dt is; semi-implicit (symplectic) Euler — same arithmetic cost — is stable for the same range and is the default in every commercial game-physics engine.
**Citations:**
- Gaffer-on-Games, *"Integration Basics"* (the canonical explanation): https://gafferongames.com/post/integration_basics/
- Wikipedia, *Semi-implicit Euler*: https://en.wikipedia.org/wiki/Semi-implicit_Euler_method
- GameDev.net, *"Implicit spring with explicit Euler"*: https://www.gamedev.net/forums/topic/330493-implicit-spring-with-explicit-euler/
**Mitigation:**
- If/when springs ship, write the integrator as **semi-implicit Euler** from day one (velocity updated first using current acceleration, then position using new velocity).
- Use a **fixed sub-step** (e.g., 240 Hz substep inside RAF) so the integrator's stability isn't subject to the page's frame-rate.
- Document this in the secondary-motion design doc — it's cheap to do right the first time and expensive to retrofit.
**Affected files / areas:** Future `SpringSimulator.js` / hair / cloth module.

---

### P049 — Lipsync via Web Speech API has uneven iOS Safari support and never produced phonemes

**Severity:** Medium
**Phase affected:** Lipsync recipe (in `06-extra-ideas.md`)
**Symptom:** "Auto-lipsync from audio" doesn't work on iPad. Web Speech API is the obvious tool, but on iOS Safari it has partial / inconsistent support and produces words, not phonemes — phoneme timing is what lipsync needs.
**Root cause:**
- Web Speech `SpeechRecognition` is marked "partial support" on Safari iOS 14.5+ per caniuse and routes audio to Apple servers (not local).
- The API surface only emits words and confidence; visemes / phonemes are not exposed.
**Citations:**
- caniuse, *Speech Recognition API*: https://caniuse.com/speech-recognition
- AddPipe, *A Deep Dive into the Web Speech API*: https://blog.addpipe.com/a-deep-dive-into-the-web-speech-api/
- Voicebot, *"Safari Enables SpeechRecognition by Default"*: https://voicebot.ai/2021/02/01/safari-enables-speechrecognition-by-default-in-tech-preview-release/
**Mitigation:**
- Don't promise lipsync from Web Speech. Plan a **phoneme model in WASM** (e.g., a small ONNX wav2vec2-phoneme model, ~25MB) for v2.
- For v1, ship a much cheaper "amplitude → mouth-open" recipe (RMS of audio envelope → blendshape parameter). This is what most casual tools (FlipaClip, ToonSquid) actually do.
**Affected files / areas:** Future LipsyncRecipe; audio import path.

---

### P050 — Audio decode mismatch: `decodeAudioData` resamples silently, RAF runs at display rate

**Severity:** Low
**Phase affected:** Audio import / playback synchronisation
**Symptom:** A user imports a 48 kHz AAC file on an iPad with a 44.1 kHz AudioContext (older iPad), or 44.1 kHz on a newer device with 48 kHz default. `decodeAudioData` resamples to the context rate without telling the caller, and timing-sensitive code that assumes "sample N is at time N / 48000" drifts.
**Root cause:** MDN: *"The decoded AudioBuffer is resampled to the AudioContext's sampling rate."* Safari on iOS reports 44.1 kHz default on older devices, 48 kHz on newer. There's no API to query "what rate will this file decode to" before calling.
**Citations:**
- MDN, `BaseAudioContext.decodeAudioData()`: https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext/decodeAudioData
- AudioCipher, *Decode Audio Browser Web Audio API*: https://audiocipher.app/blog/decode-audio-browser-web-audio-api
- W3C WebCodecs Issue #366, *"Decoding mp3/ogg/aac to fix decodeAudioData shortcomings"*: https://github.com/w3c/webcodecs/issues/366
**Mitigation:**
- Always read `audioBuffer.sampleRate` after decode and use *that* for any time-domain math, not a hardcoded constant.
- Phase 3, when WebCodecs is widely available (iOS 26+), migrate to WebCodecs `AudioDecoder` which doesn't auto-resample.
- For audio↔animation sync, use the AudioContext's `currentTime` as the master clock (not `performance.now()` or RAF).
**Affected files / areas:** Future audio-import path; Animation playhead sync logic.

---

## 4. Summary table (sorted by severity)

| ID | Title | Severity | Phase | One-line mitigation |
|---|---|---|---|---|
| **P026** | `magicCut()` no-alpha source | **Blocker** | Magic Animate cut | Detect no-alpha and route to segmentation fallback (U²-Net WASM) |
| P027 | AA halo / sliver regions | High | Magic Animate cut | Morphological open + un-premultiply + min-area floor |
| P028 | Overlapping parts merge | High | Magic Animate | Prefer layered imports; demo gallery curates non-overlapping characters |
| P029 | earcut not guaranteed correct | High | Mesh gen | Always run `earcut.deviation()`; fall back to libtess.js |
| P030 | Density slider sliver triangles | High | Rig density | Replace centroid filter with CDT + minimum-angle reject |
| P033 | LBS candy-wrapper | High | Animate | Clamp rotation range; plan DQS for Phase 3 |
| P034 | 64-bone palette ceiling | High | Multi-char | Switch palette to RGBA32F texture |
| P037 | Auto-Rig non-humanoid fail | High | Magic Animate | Ship template gallery + PCA orientation detection |
| P043 | Live-rec decimation algorithm | High | Perform mode | Choose RDP; expose epsilon in physical units |
| P045 | Group/bone compose order | High | Groups | Pin order in schema doc + regression test |
| P031 | Concave shapes need CDT | Medium | Rig density | CDT for high-concavity regions only |
| P032 | Delaunator collinear instability | Medium | Rig density | PCA-detect collinear, inject jitter or use strip template |
| P035 | 4-influence limit silent drop | Medium | Skin paint | UI affordance when 5th is added; drop smallest, not oldest |
| P036 | `setWeight` drops oldest | Medium | Skin paint | Drop smallest-weight, not insertion-oldest |
| P038 | Auto-Bind perp-damp magic 0.15 | Medium | Auto-Bind | Adaptive factor per aspect ratio; long-term biharmonic weights |
| P039 | 2-bone IK only | Medium | Animate IK | FABRIK in Phase 3; document scope in UI |
| P041 | `lerpAngle` short-path only | Medium | Animate | Signed accumulator + skip normalisation when explicit |
| P042 | Limited easing set | Medium | Animate polish | Add Bezier handles to keyframe schema |
| P044 | Onion-skin N×deformation | Medium | Animate | Cache to FBO; default ±1; selected-only |
| P046 | Group bind invalidation | Medium | Groups | Reconciliation dialog on group-change |
| P047 | Mirror without symmetry | Medium | Mirror rig | Adopt L/R naming; nearest-pair fallback |
| P048 | Springs explicit Euler | Medium | Future springs | Semi-implicit Euler + fixed substep from day one |
| P049 | Lipsync via Web Speech | Medium | Lipsync recipe | Amplitude→mouth for v1; WASM phoneme model later |
| P040 | IK target inside chain | Low | Animate IK | Graph-cycle validation at assignment time |
| P050 | Audio decode resample | Low | Audio import | Use `audioBuffer.sampleRate` post-decode |

---

## 5. Math reference

### 5.1 Why "Delaunay-with-filter" isn't a CDT (and the breathing chest will eventually need one)

`MeshHelper.fromPolygonWithDensity` computes the Delaunay triangulation over (boundary ∪ interior) points and filters triangles whose centroid lies outside the polygon. This works for *moderately* non-convex shapes (a kidney bean) but is wrong for shapes whose concavity is deeper than a triangle's circumscribed circle — most obviously a "C" or "U" or any shape with thin fingers. In those cases:

- Delaunay returns the triangulation of the **convex hull** of the point set.
- A triangle whose centroid is inside the polygon but whose **edge** crosses the concavity is kept (centroid is the wrong test) — that triangle's vertices are on opposite sides of the gap and drag each other under deformation.
- A genuine **Constrained Delaunay Triangulation (CDT)** treats boundary edges as constraints; the resulting triangulation is *forced* to contain every boundary edge as an actual triangle edge, eliminating cross-concavity triangles entirely.

The relevant academic reference is Chew's algorithm (Chew 1989) and Shewchuk's Triangle (1996); GEOS' `ConstrainedDelaunayTriangulator` is a production implementation. For a JS shop, `cdt2d` (npm) is the obvious port. See:
- https://en.wikipedia.org/wiki/Constrained_Delaunay_triangulation
- Shewchuk, *Delaunay Refinement Algorithms for Triangular Mesh Generation* (2002): https://people.eecs.berkeley.edu/~jrs/papers/2dj.pdf

### 5.2 LBS vs DQS: candy-wrapper, joint-bulge, and the cheap 2D alternative

Linear blend skinning blends *transformation matrices*: `v' = Σ wᵢ · (Mᵢ v)`. Blending matrices is linear in M-space, but the **rotation submatrices live on SO(2) / SO(3)** — a non-Euclidean manifold. As you average two rotations of opposite signs, the determinant shrinks toward zero (the "candy-wrapper" pinch).

Dual Quaternion Skinning blends in *quaternion + dual-quaternion* space (a sphere bundle); the blended transform stays close to rigid after re-normalisation, eliminating candy-wrapper at the cost of joint-bulging (the joint becomes too round, because two rotations averaged on the sphere produce a wider-arc result than averaged in M-space).

For **2D**, both effects are less severe than in 3D because the rotation manifold is just S¹. A practical 2D trick — used by Spine for character work — is **counter-scale** the bone: when the bone's rotation deviates more than ~45° from rest, slightly elongate it along its axis to fight the volume loss. Cheap, ugly under microscope, but visually convincing for a breathing torso.

Canonical refs:
- Kavan, Collins, Žára, O'Sullivan, *Geometric Skinning with Approximate Dual Quaternion Blending* (TOG 2008): https://dl.acm.org/doi/10.1145/1409625.1409627
- Jacobson, Deng, Kavan, Lewis, SIGGRAPH 2014 Course on Skinning: https://skinning.org/

### 5.3 Floating-point drift in repeated bone matrix products

`hierarchy.updateAll()` recomposes every world matrix every frame from local TRS components — so MMP is *not* in the multiply-the-previous-matrix-forever camp and is therefore mostly safe from drift. However, the LBS palette `worldCurrent × inverseRest` (`src/core/BoneHierarchy.js:88`) is a product of two matrices each computed from float32 inputs. Over a 60-second animation at 60fps, accumulated multiplications introduce visible shear if the architecture ever changes to keep a running matrix.

bitsquid's classic post explains why storing rotation separately (e.g., as a single rotation float or quaternion) and reconstructing the matrix each frame is the standard remedy: http://bitsquid.blogspot.com/2012/07/matrices-rotation-scale-and-drifting.html

MMP already does this (bones store TRS scalars, world is recomposed each frame), so this is a *latent* issue — flagged here to guard against well-meaning future refactors that "optimise" by caching world matrices across frames.

---

## 6. Citations index (by topic)

### Triangulation & meshing
- earcut: https://github.com/mapbox/earcut
- delaunator: https://github.com/mapbox/delaunator
- Aichholzer et al., *Delaunay Triangulations of Degenerate Point Sets*: https://arxiv.org/pdf/1510.04608
- Mei & Tipper, *Ear-Clipping Based Algorithms*: https://arxiv.org/abs/1212.6038
- Wikipedia, *Constrained Delaunay triangulation*: https://en.wikipedia.org/wiki/Constrained_Delaunay_triangulation
- GEOS CDT: https://libgeos.org/doxygen/classgeos_1_1triangulate_1_1polygon_1_1ConstrainedDelaunayTriangulator.html
- Shewchuk, *Delaunay Refinement*: https://people.eecs.berkeley.edu/~jrs/papers/2dj.pdf

### Skinning, LBS, DQS
- Kavan et al. 2008, *Geometric Skinning with Approximate Dual Quaternion Blending*: https://dl.acm.org/doi/10.1145/1409625.1409627
- SIGGRAPH 2014 Course, *Skinning: Real-time Shape Deformation*: https://skinning.org/direct-methods.pdf
- Kavan & Collins, *Automatic Linearization of Nonlinear Skinning*: https://users.cs.utah.edu/~ladislav/kavan09automatic/kavan09automatic.pdf
- Stanford CS248 *Skinning*: https://web.stanford.edu/class/cs248/pdf/class_13_skinning.pdf
- Kim 2014, *Bulging-free DQS*: https://onlinelibrary.wiley.com/doi/abs/10.1002/cav.1604
- Disney Animation, *Enhanced DQS for Production*: https://disneyanimation.com/publications/enhanced-dual-quaternion-skinning-for-production-use/
- Baran & Popović, *Automatic Rigging and Animation of 3D Characters*: https://people.csail.mit.edu/ibaran/papers/2007-SIGGRAPH-Pinocchio.pdf

### Industry runtime docs (Spine, Live2D, Unity, Unreal)
- Spine Weights: http://esotericsoftware.com/spine-weights
- Spine Graph (Bezier curves per keyframe): http://esotericsoftware.com/spine-graph
- Spine Dopesheet: http://esotericsoftware.com/spine-dopesheet
- Spine Metrics (perf): http://esotericsoftware.com/spine-metrics
- Live2D Deformers: https://docs.live2d.com/en/cubism-editor-manual/deformer/
- Live2D Performance: https://docs.live2d.com/en/cubism-editor-manual/performance/
- Live2D Deformer Hierarchy cookbook: https://r3dhummingbird.gitbook.io/live2d-cubism-cookbook/modeling-and-rigging/deformer-hierarchy
- Unity 2D IK: https://docs.unity3d.com/Packages/com.unity.2d.animation@10.2/manual/2DIK.html
- Unity BoneWeight: https://docs.unity3d.com/ScriptReference/BoneWeight.html
- Unreal additive blending: https://docs.unrealengine.com/4.27/en-US/AnimatingObjects/SkeletalMeshAnimation/AnimHowTo/AdditiveAnimations
- Blender bone naming: https://docs.blender.org/manual/en/2.90/animation/armatures/bones/editing/naming.html
- Blender T31919, *4-influence limit*: https://developer.blender.org/T31919
- Auto-Rig Pro docs: https://www.lucky3d.fr/auto-rig-pro/doc/auto_rig.html

### IK
- MoCapOnline, *IK in Games Guide*: https://mocaponline.com/blogs/mocap-news/inverse-kinematics-games-guide
- Aristidou & Lasenby, *FABRIK*: https://www.sciencedirect.com/science/article/abs/pii/S1524070311000178

### Background removal / image processing
- Xu et al., *Deep Image Matting* (CVPR 2017): https://arxiv.org/pdf/1703.03872
- Sengupta et al., *Background Matting*: https://arxiv.org/pdf/2002.04433
- remove.bg: https://www.remove.bg/
- Castofly, *How does image background removal work?*: https://www.castofly.com/post/how-does-image-background-removal-work
- Adobe Helpx, *Fringe pixels*: https://helpx.adobe.com/photoshop/desktop/make-selections/refine-modify-selections/fringe-pixels-around-a-selection.html
- LearnOpenCV, *U²-Net*: https://learnopencv.com/u2-net-image-segmentation/

### Animation interpolation & decimation
- Wikipedia, *Slerp* (shortest path): https://en.wikipedia.org/wiki/Slerp
- glTF Issue #2073, *LINEAR rotation and shortest path*: https://github.com/KhronosGroup/glTF/issues/2073
- MDN, `cubic-bezier()`: https://developer.mozilla.org/en-US/docs/Web/CSS/easing-function/cubic-bezier
- MDN, `animation-timing-function`: https://developer.mozilla.org/en-US/docs/Web/CSS/animation-timing-function
- Wikipedia, *Ramer-Douglas-Peucker*: https://en.wikipedia.org/wiki/Ramer%E2%80%93Douglas%E2%80%93Peucker_algorithm
- psimpl, *Reumann-Witkam*: https://psimpl.sourceforge.net/reumann-witkam.html
- Fleischmann, *Line simplification algorithms*: https://martinfleischmann.net/line-simplification-algorithms/

### Numerical integration & matrix drift
- Gaffer-on-Games, *Integration Basics*: https://gafferongames.com/post/integration_basics/
- Wikipedia, *Semi-implicit Euler*: https://en.wikipedia.org/wiki/Semi-implicit_Euler_method
- bitsquid, *Matrices, Rotation, Scale and Drifting*: http://bitsquid.blogspot.com/2012/07/matrices-rotation-scale-and-drifting.html
- Gamedeveloper, *In-depth: Matrices, rotation, scale and drifting*: https://www.gamedeveloper.com/programming/in-depth-matrices-rotation-scale-and-drifting

### Web platform (audio, speech, codecs, WebGL)
- MDN, `decodeAudioData`: https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext/decodeAudioData
- W3C WebCodecs Issue #366: https://github.com/w3c/webcodecs/issues/366
- caniuse, *WebCodecs*: https://caniuse.com/webcodecs
- caniuse, *Speech Recognition*: https://caniuse.com/speech-recognition
- AddPipe, *Web Speech API deep dive*: https://blog.addpipe.com/a-deep-dive-into-the-web-speech-api/
- MDN, *WebGL best practices*: https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices
- WebGL Fundamentals, *Cross Platform Issues*: https://webglfundamentals.org/webgl/lessons/webgl-cross-platform-issues.html
- WebGL Fundamentals, *Precision Issues*: https://webglfundamentals.org/webgl/lessons/webgl-precision-issues.html
- WebGL Fundamentals, *Skinning*: https://webglfundamentals.org/webgl/lessons/webgl-skinning.html
- Khronos forum, *Max uniform matrix array size*: https://community.khronos.org/t/max-uniform-matrix-array-size/56173

### Transformation order / hierarchies
- Microsoft Learn, *Why Transformation Order Is Significant*: https://learn.microsoft.com/en-us/dotnet/desktop/winforms/advanced/why-transformation-order-is-significant
- Microsoft Learn, *Matrix Representation of Transformations*: https://learn.microsoft.com/en-us/windows/win32/gdiplus/-gdiplus-matrix-representation-of-transformations-about
- `paroj.github.io/gltut`, *Fun with Matrices*: https://paroj.github.io/gltut/Positioning/Tut06%20Fun%20with%20Matrices.html

### Onion skinning / authoring tools
- Houdini, *Using Onion Skinning*: https://www.sidefx.com/docs/houdini/character/object_level/onionskinning.html
- Blender, *Onion Skinning in 4.2*: https://irendering.net/discovering-onion-skinning-in-animation-in-blender-4-2/
- Wikipedia, *Onion skinning*: https://en.wikipedia.org/wiki/Onion_skinning
