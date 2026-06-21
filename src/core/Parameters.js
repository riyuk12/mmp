/**
 * Parameter evaluation — the runtime control layer above bones.
 *
 * A parameter is a named float {min,max,default,value}. A binding maps that
 * parameter onto rig targets; each target lerps a bone property between its
 * `atMin` pose (param == min) and `atMax` pose (param == max). Setting the
 * value — from a slider, from code (player.setParameter), or from a live
 * signal (face tracker, audio) — drives the rig identically.
 *
 * Pure module: no DOM, no EventBus. Safe to reuse from the headless runtime.
 * See docs/08-runtime-control-plan.md §3 Feature 2.
 */
export class ParamHelper {
  /**
   * Apply all parameter bindings to the bone hierarchy. Call AFTER the rest
   * pose is applied and BEFORE animation tracks, so an animation track on the
   * same property can still override a parameter (v1 "tracks win" semantics).
   *
   * @param {Array} parameters       project.parameters
   * @param {Array} bindings         project.parameterBindings
   * @param {BoneHierarchy} hierarchy
   */
  static apply(parameters, bindings, hierarchy) {
    if (!parameters?.length || !bindings?.length) return;
    const byId = new Map(parameters.map(p => [p.id, p]));

    for (const binding of bindings) {
      const param = byId.get(binding.parameterId);
      if (!param) continue;
      const span = (param.max - param.min) || 1;
      const norm = Math.max(0, Math.min(1, (param.value - param.min) / span));

      for (const target of binding.targets ?? []) {
        const node = hierarchy.getBone(target.boneId);
        if (!node) continue;
        const a = target.atMin ?? 0;
        const b = target.atMax ?? 0;
        node.localTransform[target.property] = a + (b - a) * norm;
      }
    }
  }

  /** Find a parameter by id. */
  static get(parameters, id) {
    return parameters?.find(p => p.id === id) ?? null;
  }

  /** Find a parameter by case-insensitive name (convenience for code/API). */
  static getByName(parameters, name) {
    const n = String(name).toLowerCase();
    return parameters?.find(p => p.name.toLowerCase() === n) ?? null;
  }

  /** Set a parameter's value, clamped to its range. Returns the clamped value. */
  static setValue(param, value) {
    if (!param) return undefined;
    param.value = Math.max(param.min, Math.min(param.max, value));
    return param.value;
  }

  /** Reset every parameter to its default. */
  static resetAll(parameters) {
    for (const p of parameters ?? []) p.value = p.default;
  }
}
