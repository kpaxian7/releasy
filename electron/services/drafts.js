import { FORBIDDEN_KEYS } from "./appCache.js";
import { readJson, updateJson } from "./storage.js";

export const DRAFT_SCHEMA_VERSION = 1;

export const BINDINGS_STORE_FILE = "bindings.json";
export const BINDING_UI_STORE_FILE = "binding-ui.json";
export const SCREENSHOT_QUEUES_FILE = "screenshot-queues.json";
export const METADATA_DRAFTS_FILE = "metadata-drafts.json";

const ALL_DRAFT_FILES = [
  BINDINGS_STORE_FILE,
  BINDING_UI_STORE_FILE,
  SCREENSHOT_QUEUES_FILE,
  METADATA_DRAFTS_FILE
];

/**
 * 按键命名空间将不同领域的本地持久化隔离到独立 JSON 文件：
 * - `__bindings__:*` → `bindings.json`（应用配对关系）
 * - `binding::*::ui` → `binding-ui.json`（分端标记与激活语言）
 * - `shots:*` → `screenshot-queues.json`（含 base64 缩略图的高频读写队列，损坏不影响绑定）
 * - 其余（`apple::*` / `google::*`）→ `metadata-drafts.json`（版本未同步文案草稿）
 */
export function resolveDraftBucketFile(key) {
  if (key.startsWith("__bindings__:")) return BINDINGS_STORE_FILE;
  if (key.startsWith("binding::") && key.endsWith("::ui")) return BINDING_UI_STORE_FILE;
  if (key.startsWith("shots:")) return SCREENSHOT_QUEUES_FILE;
  return METADATA_DRAFTS_FILE;
}

function normalizeEntriesContainer(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { schemaVersion: DRAFT_SCHEMA_VERSION, entries: {} };
  }
  // 兼容旧版扁平结构（直接以 key 为顶层属性）
  if (raw.entries && typeof raw.entries === "object" && !Array.isArray(raw.entries)) {
    return {
      schemaVersion: typeof raw.schemaVersion === "number" ? raw.schemaVersion : DRAFT_SCHEMA_VERSION,
      entries: { ...raw.entries }
    };
  }
  const entries = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k === "schemaVersion" || FORBIDDEN_KEYS.has(k)) continue;
    if (v && typeof v === "object" && "data" in v) {
      entries[k] = v;
    }
  }
  return { schemaVersion: DRAFT_SCHEMA_VERSION, entries };
}

export async function saveDraftEntry(rawKey, data) {
  const key = String(rawKey || "").trim();
  if (!key || FORBIDDEN_KEYS.has(key)) return { ok: false, reason: "invalid draft key" };
  const fileName = resolveDraftBucketFile(key);
  const savedAt = new Date().toISOString();
  await updateJson(fileName, { schemaVersion: DRAFT_SCHEMA_VERSION, entries: {} }, (stored) => {
    const container = normalizeEntriesContainer(stored);
    container.entries[key] = { data: data ?? null, savedAt };
    return container;
  });
  return { ok: true, savedAt, fileName };
}

export async function getDraftEntry(rawKey) {
  const key = String(rawKey || "").trim();
  if (!key || FORBIDDEN_KEYS.has(key)) return null;
  const fileName = resolveDraftBucketFile(key);
  const stored = normalizeEntriesContainer(await readJson(fileName, {}));
  if (Object.hasOwn(stored.entries, key)) {
    return stored.entries[key] || null;
  }
  // 平滑读取过渡：若拆分后的新文件尚无该键，回退检查旧版合并的 metadata-drafts.json
  if (fileName !== METADATA_DRAFTS_FILE) {
    const legacy = normalizeEntriesContainer(await readJson(METADATA_DRAFTS_FILE, {}));
    if (Object.hasOwn(legacy.entries, key)) {
      return legacy.entries[key] || null;
    }
  }
  return null;
}

export async function clearDraftEntry(rawKey) {
  const key = String(rawKey || "").trim();
  if (!key || FORBIDDEN_KEYS.has(key)) return { ok: false, reason: "invalid draft key" };
  const fileName = resolveDraftBucketFile(key);
  await updateJson(fileName, { schemaVersion: DRAFT_SCHEMA_VERSION, entries: {} }, (stored) => {
    const container = normalizeEntriesContainer(stored);
    if (!Object.hasOwn(container.entries, key)) return undefined;
    delete container.entries[key];
    return container;
  });
  if (fileName !== METADATA_DRAFTS_FILE) {
    await updateJson(METADATA_DRAFTS_FILE, { schemaVersion: DRAFT_SCHEMA_VERSION, entries: {} }, (stored) => {
      const container = normalizeEntriesContainer(stored);
      if (!Object.hasOwn(container.entries, key)) return undefined;
      delete container.entries[key];
      return container;
    });
  }
  return { ok: true };
}

export async function clearDraftEntriesByPrefix(rawPrefixes) {
  const prefixes = Array.isArray(rawPrefixes)
    ? rawPrefixes.map((item) => String(item || "").trim()).filter(Boolean)
    : [];
  if (prefixes.length === 0) return { ok: false, reason: "missing prefixes", removed: 0 };
  let removed = 0;
  for (const fileName of ALL_DRAFT_FILES) {
    await updateJson(fileName, { schemaVersion: DRAFT_SCHEMA_VERSION, entries: {} }, (stored) => {
      const container = normalizeEntriesContainer(stored);
      let fileChanged = false;
      for (const key of Object.keys(container.entries)) {
        if (prefixes.some((prefix) => key.startsWith(prefix))) {
          delete container.entries[key];
          removed += 1;
          fileChanged = true;
        }
      }
      return fileChanged ? container : undefined;
    });
  }
  return { ok: true, removed };
}
