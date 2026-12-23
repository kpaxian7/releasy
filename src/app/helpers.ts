import type { AppleBuildOption, DeployState, GoogleBundleOption, StoreKind } from "../types";
import type { UnifiedFieldSpec } from "../console/fields";

/**
 * AppInner 用到的纯函数集合（无 React/状态依赖，便于单测与复用）。
 * 从 App.tsx 抽出，行为不变。
 */

export function appleBuildStatusFromProcessingState(state?: string): DeployState["status"] {
  const normalized = (state || "").toUpperCase();
  if (normalized === "VALID") return "ready";
  if (normalized === "FAILED" || normalized === "INVALID") return "error";
  return "processing";
}

/** 构建按上传时间从新到旧排序;没有上传时间的排在最后。 */
export function sortBuildsNewestFirst(builds: AppleBuildOption[]): AppleBuildOption[] {
  const time = (build: AppleBuildOption) => {
    const value = Date.parse(build.uploadedDate || "");
    return Number.isFinite(value) ? value : 0;
  };
  return [...builds].sort((left, right) => time(right) - time(left));
}

/**
 * 合并构建列表:同一构建以新到的数据为准,但新数据缺的字段(如轮询结果没带上传时间)沿用已有值;
 * 结果始终按上传时间从新到旧排列,preferredId(当前选中)只保证不被数量上限截掉。
 * 曾把选中项固定排在第一位:处理中时选了旧构建,新构建处理完后就排到了它后面。
 */
export function mergeAppleBuildOptions(
  current: AppleBuildOption[] = [],
  incoming: AppleBuildOption[] = [],
  preferredId = "",
  limit = 4
) {
  const byId = new Map<string, AppleBuildOption>();
  for (const build of current) {
    if (build?.id) byId.set(build.id, build);
  }
  for (const build of incoming) {
    if (!build?.id) continue;
    const previous = byId.get(build.id);
    if (!previous) {
      byId.set(build.id, build);
      continue;
    }
    const merged: AppleBuildOption = { ...previous };
    for (const [key, value] of Object.entries(build) as [keyof AppleBuildOption, unknown][]) {
      if (value !== undefined && value !== null && value !== "") {
        (merged as unknown as Record<string, unknown>)[key] = value;
      }
    }
    byId.set(build.id, merged);
  }
  const sorted = sortBuildsNewestFirst([...byId.values()]);
  const kept = sorted.slice(0, limit);
  if (preferredId && !kept.some((build) => build.id === preferredId)) {
    const preferred = sorted.find((build) => build.id === preferredId);
    if (preferred) return sortBuildsNewestFirst([...kept.slice(0, Math.max(0, limit - 1)), preferred]);
  }
  return kept;
}

export function suggestNextVersionString(versions: { versionString?: string }[] = []) {
  let best: number[] | null = null;
  for (const item of versions) {
    const raw = String(item?.versionString || "").trim().replace(/^v/i, "");
    if (!/^\d+(\.\d+)*$/.test(raw)) continue;
    const parts = raw.split(".").map((piece) => Number.parseInt(piece, 10));
    if (parts.some((value) => !Number.isFinite(value))) continue;
    if (!best) {
      best = parts;
      continue;
    }
    const compare = (a: number[], b: number[]) => {
      const len = Math.max(a.length, b.length);
      for (let i = 0; i < len; i += 1) {
        const av = a[i] ?? 0;
        const bv = b[i] ?? 0;
        if (av !== bv) return av - bv;
      }
      return 0;
    };
    if (compare(parts, best) > 0) best = parts;
  }
  if (!best || best.length === 0) return "";
  const bumped = [...best];
  bumped[bumped.length - 1] += 1;
  return bumped.join(".");
}

// Local-draft key (SharedPreferences-style): one slot per app + version, so a
// "临时保存" can be resumed after the app is restarted. The app identifier is the
// package name (Google) / Apple ID; the version uses its stable id.
export function draftKey(store: StoreKind, appIdentifier: string, versionId: string): string {
  return `${store}::${String(appIdentifier || "").trim()}::${String(versionId || "").trim()}`;
}

// 把本地化代码归并到「语言」维度，用于翻译去重。
// 英语各地区（en-AU / en-CA / en-US / en-GB）→ en；西/法/葡各地区同理，只翻一份后复用到同组所有地区。
// 中文按书写系统拆分：简体（zh-Hans / zh-CN / zh-SG）与繁体（zh-Hant / zh-TW / zh-HK / zh-MO）互不通用，必须分开翻译。
export function baseLanguageOf(code: string): string {
  const lower = String(code || "").trim().toLowerCase();
  if (!lower) return lower;
  if (lower.startsWith("zh")) {
    return /hant|tw|hk|mo/.test(lower) ? "zh-hant" : "zh-hans";
  }
  return lower.split(/[-_]/)[0];
}

// 译文兜底裁剪:关键词是逗号分隔词表,译文常比原文长而超 AS 100 上限。
// 整条丢弃尾部关键词以卡进上限(不截断单个词);其它字段不安全硬截,留给校验提示由人工处理。
export function clampTranslated(spec: UnifiedFieldSpec, value: string): string {
  if (spec.key !== "keywords") return value;
  const limit = spec.limits?.apple;
  if (!limit || Array.from(value).length <= limit) return value;
  // 译文常用全角逗号/顿号分隔(中日文),只按半角逗号切会整串超限而被裁成空串
  let out = "";
  for (const raw of value.split(/[,，、]/)) {
    const part = raw.trim();
    if (!part) continue;
    const next = out ? `${out},${part}` : part;
    if (Array.from(next).length > limit) break;
    out = next;
  }
  // 连第一个词都放不下时保留原文交给校验提示人工处理,不能把译文清空
  return out || value;
}

/** 合并 GP bundle 列表并保证刚上传或当前选中的 versionCode 始终可见（最多保留 3 条，按 versionCode 倒序）。 */
export function mergeGoogleBundleList(
  existing: GoogleBundleOption[],
  incoming: GoogleBundleOption[],
  pinnedCode?: number
): GoogleBundleOption[] {
  const byCode = new Map<number, GoogleBundleOption>();
  for (const item of [...existing, ...incoming]) {
    const code = Number(item.versionCode);
    if (!Number.isFinite(code) || code <= 0) continue;
    const prev = byCode.get(code);
    byCode.set(code, {
      versionCode: code,
      ...(item.name || prev?.name ? { name: item.name || prev?.name } : {})
    });
  }
  const sorted = Array.from(byCode.values()).sort((a, b) => b.versionCode - a.versionCode);
  const topThree = sorted.slice(0, 3);
  if (pinnedCode && byCode.has(pinnedCode) && !topThree.some((b) => b.versionCode === pinnedCode)) {
    return [...topThree.slice(0, 2), byCode.get(pinnedCode)!].sort((a, b) => b.versionCode - a.versionCode);
  }
  return topThree;
}
