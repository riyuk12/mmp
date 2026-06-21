/**
 * Multi-project library over the existing IndexedDB `kv` store (db.js).
 *
 * Rather than bump the IDB schema, projects live as prefixed keys in the same
 * `kv` store — the db.js header explicitly anticipated this for "Phase 2
 * (multi-project)". Metadata and heavy data are split so the gallery can list
 * projects (name + thumbnail) without loading every atlas Blob:
 *
 *   proj:<id>      → { id, name, createdAt, updatedAt, thumbnail }   (light)
 *   projdata:<id>  → { project, atlas: Blob, atlasKey }              (heavy)
 *   app.currentProjectId → <id>                                      (pointer)
 *
 * IDs are crypto.randomUUID(). All values are structured-clonable so IDB stores
 * them natively (Blobs included — no base64).
 */
import { idb } from './db.js';

const META    = 'proj:';
const DATA    = 'projdata:';
const CURRENT = 'app.currentProjectId';

function uid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'p_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}

export const ProjectLibrary = {
  /** All project metadata, most-recently-updated first (no heavy Blobs loaded). */
  async list() {
    const keys = await idb.keys();
    const metaKeys = keys.filter(k => typeof k === 'string' && k.startsWith(META));
    const metas = await Promise.all(metaKeys.map(k => idb.get(k)));
    return metas.filter(Boolean).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  },

  async getMeta(id) { return idb.get(META + id); },
  /** Heavy record: { project, atlas: Blob, atlasKey }. */
  async getData(id) { return idb.get(DATA + id); },
  async exists(id)  { return !!(await idb.get(META + id)); },

  async getCurrentId() { return (await idb.get(CURRENT)) ?? null; },
  async setCurrentId(id) { return idb.set(CURRENT, id); },

  /** Create an empty project record; returns its id. */
  async create(name = 'Untitled') {
    const id = uid();
    const now = Date.now();
    await idb.set(META + id, { id, name, createdAt: now, updatedAt: now, thumbnail: null });
    return id;
  },

  /**
   * Upsert. Always touches updatedAt. `project` (and optionally `atlasBlob`)
   * only rewrite the heavy record when provided, so a rename / thumbnail-only
   * call doesn't reserialize the atlas.
   */
  async save(id, { project, atlasBlob, atlasKey, name, thumbnail } = {}) {
    const now = Date.now();
    const prevMeta = (await idb.get(META + id)) ?? { id, createdAt: now };
    const meta = {
      id,
      name: name ?? prevMeta.name ?? 'Untitled',
      createdAt: prevMeta.createdAt ?? now,
      updatedAt: now,
      thumbnail: thumbnail !== undefined ? thumbnail : (prevMeta.thumbnail ?? null),
    };
    await idb.set(META + id, meta);

    if (project !== undefined) {
      const prev = (await idb.get(DATA + id)) ?? {};
      await idb.set(DATA + id, {
        project,
        atlas:    atlasBlob !== undefined ? atlasBlob : prev.atlas,
        atlasKey: atlasKey  !== undefined ? atlasKey  : prev.atlasKey,
      });
    }
    return meta;
  },

  async rename(id, name) {
    const meta = await idb.get(META + id);
    if (!meta) return;
    meta.name = name || meta.name;
    meta.updatedAt = Date.now();
    await idb.set(META + id, meta);
  },

  /** Deep-copy a project into a new id (atlas Blob is shared — Blobs are immutable). */
  async duplicate(id) {
    const meta = await idb.get(META + id);
    if (!meta) return null;
    const data = await idb.get(DATA + id);
    const newId = uid();
    const now = Date.now();
    await idb.set(META + newId, {
      id: newId, name: (meta.name || 'Untitled') + ' copy',
      createdAt: now, updatedAt: now, thumbnail: meta.thumbnail ?? null,
    });
    if (data) {
      await idb.set(DATA + newId, {
        project: JSON.parse(JSON.stringify(data.project)),
        atlas: data.atlas,
        atlasKey: data.atlasKey,
      });
    }
    return newId;
  },

  async delete(id) {
    await idb.del(META + id);
    await idb.del(DATA + id);
    if ((await this.getCurrentId()) === id) await idb.del(CURRENT);
  },
};
