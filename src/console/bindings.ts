import type { StoreKind } from "../types";
import type { UnifiedFieldKey } from "./fields";
import type { BindingMode } from "./unified";

/**
 * 应用绑定（spec 步骤 00-A）：一个 App Store 应用 ⇄ 一个 Google Play 应用的手动配对，
 * 可仅含一端（单端绑定，稍后补绑）。绑定是工作台的顶层对象，发布与草稿挂在绑定之下。
 *
 * 持久化复用主进程的元数据草稿存储（metadata-drafts.json，经 saveMetadataDraft IPC），
 * 不新增 IPC 面：索引存于 BINDINGS_KEY，单绑定的界面状态存于 bindingUiKey(id)。
 */

export interface BindingEnd {
  accountId: string;
  /** 端内应用 id（apple = selectedAppId/appleId，google = packageName 同 id） */
  appId: string;
  /** 展示标识：apple = bundleId，google = packageName */
  identifier: string;
  name: string;
  iconUrl?: string;
  /** apple 专用：数字 appleId（IPC 多处需要） */
  appleId?: string;
}

export interface AppBinding {
  id: string;
  apple?: BindingEnd;
  google?: BindingEnd;
  createdAt: string;
  updatedAt: string;
  /** 最近编辑的发布版本号（历史字段,卡片已改为展示两端线上最新状态） */
  lastEditedVersion?: string;
  /** 两端线上最新版本状态快照(绑定卡展示;绑定页可见时后台刷新并落盘) */
  endStatus?: Partial<Record<StoreKind, { version: string; state: string; checkedAt: string }>>;
}

/** 每语言翻译状态：主语言=source，已翻译=done，待翻译=pending。 */
export type LocaleStatus = "source" | "done" | "pending";

/** 绑定级界面状态：分端标记 + 统一语言集 + 翻译状态（随草稿持久化）。 */
export interface ConsoleUiState {
  /** 已开启「分端编辑」的字段（字段级、对所有语言一致） */
  splitFields: UnifiedFieldKey[];
  /** 统一语言集（含主语言，三步共用） */
  locales: string[];
  localeStatus: Record<string, LocaleStatus>;
  /** 用户在工作台显式新增的统一语言码（某端当时锁定时，待后续新建可编辑版本后自动补建） */
  addedLocales?: string[];
  /** 当前编辑语言（点击 chip 全局切换） */
  activeLocale: string;
  /** 最近一次「翻译全部」时各 localized 字段的主语言源文;当前源文与之不同 → 翻译全部红点。 */
  translationBaseline?: Partial<Record<UnifiedFieldKey, string>>;
}

export const BINDINGS_KEY = "__bindings__:v1";

export function bindingUiKey(bindingId: string): string {
  return `binding::${bindingId}::ui`;
}

export function newBindingId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `bind-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function bindingModeOfBinding(binding: AppBinding): BindingMode {
  if (binding.apple && binding.google) return "dual";
  return binding.apple ? "apple" : "google";
}

export interface BindingDisplayInfo {
  /** 综合展示名：双端异名时拼为 "iOS 名 / Android 名"，双端同名或单端时返回单一名称 */
  name: string;
  /** 主名称（优先 App Store，无则 Google Play） */
  primaryName: string;
  appleName: string;
  googleName: string;
  /** 双端均已绑定且去除首尾空白后的名称不同 */
  hasDistinctNames: boolean;
  /** 是否同时绑定了 App Store 与 Google Play 两端 */
  isDual: boolean;
  /** 主图标回退（优先 App Store，无则 Google Play） */
  iconUrl?: string;
  appleIconUrl?: string;
  googleIconUrl?: string;
}

/**
 * 展示名与图标：
 * - 单端或双端同名时返回单一名称；双端名称不同时同时保留两端名称并拼出综合名，供通知、弹窗与双行组件使用。
 * - 图标同时透出两端独立 iconUrl 及主回退 iconUrl。
 * 无名时返回空串，由调用方用 t("common.unnamedApp") 兜底（保持 i18n）。
 */
export function bindingDisplay(binding: AppBinding): BindingDisplayInfo {
  const appleName = (binding.apple?.name || "").trim();
  const googleName = (binding.google?.name || "").trim();
  const isDual = Boolean(binding.apple && binding.google);
  const hasDistinctNames = Boolean(isDual && appleName && googleName && appleName !== googleName);
  const primaryName = appleName || googleName;
  const name = hasDistinctNames ? `${appleName} / ${googleName}` : primaryName;
  return {
    name,
    primaryName,
    appleName,
    googleName,
    hasDistinctNames,
    isDual,
    iconUrl: binding.apple?.iconUrl || binding.google?.iconUrl,
    appleIconUrl: binding.apple?.iconUrl,
    googleIconUrl: binding.google?.iconUrl
  };
}

export function bindingEnd(binding: AppBinding, store: StoreKind): BindingEnd | undefined {
  return store === "apple" ? binding.apple : binding.google;
}

/** 一端应用同时只属于一个绑定（spec 步骤 00-A 规则 3）。 */
export function isAppBound(bindings: AppBinding[], store: StoreKind, appId: string, exceptId?: string): boolean {
  return bindings.some((binding) => {
    if (exceptId && binding.id === exceptId) return false;
    const end = bindingEnd(binding, store);
    return end?.appId === appId;
  });
}

/**
 * Apple 团队密钥轮换:账号 ID 含 Key ID,新密钥是新账号,绑定要改到新账号才不会继续用已撤销的密钥。
 * 两种绑定会迁移:账号被新密钥接替(同一 Issuer ID);账号已被移除、但新密钥读得到该应用
 * (移除后 Issuer ID 查不到了,而一个应用只属于一个团队,读得到即同团队)。其它团队的绑定不动。
 * 没有绑定需要迁移时原样返回同一数组。
 */
export function migrateAppleBindings(
  bindings: AppBinding[],
  target: {
    accountId: string;
    replacedAccountIds: string[];
    /** 账号索引里现存的 Apple 账号 */
    knownAccountIds: string[];
    /** 新密钥读得到的应用 */
    visibleAppIds: string[];
  }
): { bindings: AppBinding[]; migrated: number } {
  let migrated = 0;
  const next = bindings.map((binding) => {
    const end = binding.apple;
    if (!end || end.accountId === target.accountId) return binding;
    const replaced = target.replacedAccountIds.includes(end.accountId);
    const orphaned = !target.knownAccountIds.includes(end.accountId) && target.visibleAppIds.includes(end.appId);
    if (!replaced && !orphaned) return binding;
    migrated += 1;
    return { ...binding, apple: { ...end, accountId: target.accountId } };
  });
  return { bindings: migrated > 0 ? next : bindings, migrated };
}

export function defaultConsoleUiState(primaryLocale: string): ConsoleUiState {
  return {
    splitFields: [],
    locales: [primaryLocale],
    localeStatus: { [primaryLocale]: "source" },
    activeLocale: primaryLocale,
    translationBaseline: {}
  };
}

async function readDraft<T>(key: string): Promise<T | null> {
  const api = window.releasy;
  if (!api) return null;
  try {
    const record = await api.getMetadataDraft({ key });
    return (record?.data as T) ?? null;
  } catch {
    return null;
  }
}

async function writeDraft(key: string, data: unknown): Promise<boolean> {
  const api = window.releasy;
  if (!api) return false;
  try {
    const result = await api.saveMetadataDraft({ key, data });
    return Boolean(result?.ok);
  } catch {
    return false;
  }
}

export async function loadBindings(): Promise<AppBinding[]> {
  const data = await readDraft<{ bindings: AppBinding[] }>(BINDINGS_KEY);
  return Array.isArray(data?.bindings) ? data.bindings : [];
}

export async function saveBindings(bindings: AppBinding[]): Promise<boolean> {
  return writeDraft(BINDINGS_KEY, { bindings });
}

export async function loadBindingUi(bindingId: string): Promise<ConsoleUiState | null> {
  return readDraft<ConsoleUiState>(bindingUiKey(bindingId));
}

export async function saveBindingUi(bindingId: string, state: ConsoleUiState): Promise<boolean> {
  return writeDraft(bindingUiKey(bindingId), state);
}

/**
 * 解绑：删除绑定、界面状态草稿，并真正作废该绑定两端应用的内容草稿与截图队列
 * （与确认文案「发布历史与草稿作废」一致；重新配对同一应用不会复活旧草稿）。
 */
export async function deleteBinding(bindings: AppBinding[], bindingId: string): Promise<AppBinding[]> {
  const target = bindings.find((binding) => binding.id === bindingId);
  const next = bindings.filter((binding) => binding.id !== bindingId);
  const saved = await saveBindings(next);
  if (!saved && window.releasy) {
    // 索引保存失败时不销毁草稿并返回原列表，避免重启后绑定仍在而草稿已空
    return bindings;
  }
  const api = window.releasy;
  if (api) {
    try {
      await api.clearMetadataDraft({ key: bindingUiKey(bindingId) });
      if (target && typeof api.clearMetadataDraftsByPrefix === "function") {
        // 内容草稿键:`${store}::${appIdentifier}::${versionId}`(appIdentifier:apple=appleId,google=packageName),
        // 前缀带 `::` 结尾,不会误伤别的应用。截图队列键 `shots:${store}:${appId}` 没有结尾分隔符,
        // 按前缀删会连带删掉 com.foo.app.lite 之类同前缀应用的队列,故按完整键删除
        const prefixes: string[] = [];
        const exactKeys: string[] = [];
        if (target.apple) {
          const id = target.apple.appleId || target.apple.appId;
          prefixes.push(`apple::${id}::`);
          exactKeys.push(`shots:apple:${target.apple.appId}`);
        }
        if (target.google) {
          prefixes.push(`google::${target.google.identifier}::`);
          exactKeys.push(`shots:google:${target.google.appId}`);
        }
        if (prefixes.length > 0) await api.clearMetadataDraftsByPrefix({ prefixes });
        for (const key of exactKeys) await api.clearMetadataDraft({ key });
      }
    } catch {
      // 草稿清理失败不阻塞解绑
    }
  }
  return next;
}

export interface PrunedAccountBindingsResult {
  /** 更新后的绑定列表（单端绑定被整条移除；双端绑定剥离已解绑端并降级保留另一端） */
  bindings: AppBinding[];
  /** 被整条移出「已绑定」的单端绑定数 */
  removedCount: number;
  /** 从双端配对剥离该端、保留另一端的绑定数 */
  unpairedCount: number;
  /** 本次解绑中被剥离的全部端记录（供同步清理内存截图队列、状态快照与磁盘草稿） */
  strippedEnds: { bindingId: string; end: BindingEnd }[];
}

/**
 * 计算某端商店账号解绑后对首页绑定列表的级联清理结果（纯函数，可用于弹窗前预览影响范围）：
 * - 若绑定仅含该端且账号已失效 -> 整条移除；
 * - 若绑定为双端配对且该端账号已失效 -> 剥离该端及其线上状态快照，保留另一端继续作为单端绑定可用。
 */
export function stripAccountFromBindings(
  bindings: AppBinding[],
  target: {
    store: StoreKind;
    removedAccountId: string;
    remainingAccountIds: string[];
  }
): PrunedAccountBindingsResult {
  const other: StoreKind = target.store === "apple" ? "google" : "apple";
  const remainingSet = new Set(target.remainingAccountIds);
  const now = new Date().toISOString();
  const next: AppBinding[] = [];
  const strippedEnds: { bindingId: string; end: BindingEnd }[] = [];
  let removedCount = 0;
  let unpairedCount = 0;

  for (const binding of bindings) {
    const end = bindingEnd(binding, target.store);
    if (!end) {
      next.push(binding);
      continue;
    }
    const shouldStrip =
      end.accountId === target.removedAccountId ||
      (end.accountId ? !remainingSet.has(end.accountId) : remainingSet.size === 0);
    if (!shouldStrip) {
      next.push(binding);
      continue;
    }
    strippedEnds.push({ bindingId: binding.id, end });
    const keptEnd = bindingEnd(binding, other);
    if (!keptEnd) {
      removedCount += 1;
      continue;
    }
    unpairedCount += 1;
    const keptStatus = binding.endStatus?.[other];
    const downgraded: AppBinding = {
      id: binding.id,
      ...(other === "apple" ? { apple: keptEnd } : { google: keptEnd }),
      createdAt: binding.createdAt,
      updatedAt: now,
      ...(binding.lastEditedVersion ? { lastEditedVersion: binding.lastEditedVersion } : {}),
      ...(keptStatus ? { endStatus: { [other]: keptStatus } } : {})
    };
    next.push(downgraded);
  }

  return {
    bindings: strippedEnds.length > 0 ? next : bindings,
    removedCount,
    unpairedCount,
    strippedEnds
  };
}

/**
 * 持久化执行商店账号移除后的绑定级联清理，并作废被剥离端的本地元数据草稿、截图队列与旧绑定 UI 状态。
 */
export async function pruneBindingsForRemovedAccount(
  bindings: AppBinding[],
  target: {
    store: StoreKind;
    removedAccountId: string;
    remainingAccountIds: string[];
  }
): Promise<PrunedAccountBindingsResult> {
  const plan = stripAccountFromBindings(bindings, target);
  if (plan.strippedEnds.length === 0) return plan;

  const saved = await saveBindings(plan.bindings);
  if (!saved && window.releasy) {
    return {
      bindings,
      removedCount: 0,
      unpairedCount: 0,
      strippedEnds: []
    };
  }

  const api = window.releasy;
  if (api) {
    try {
      const prefixes: string[] = [];
      const exactKeys: string[] = [];
      for (const { bindingId, end } of plan.strippedEnds) {
        // 清理旧绑定 UI 状态（单端被删时彻底回收；双端降级时重置旧分端标记与已解绑端语言集）
        exactKeys.push(bindingUiKey(bindingId));
        exactKeys.push(`shots:${target.store}:${end.appId}`);
        if (target.store === "apple") {
          prefixes.push(`apple::${end.appleId || end.appId}::`);
        } else {
          prefixes.push(`google::${end.identifier}::`);
        }
      }
      if (prefixes.length > 0 && typeof api.clearMetadataDraftsByPrefix === "function") {
        await api.clearMetadataDraftsByPrefix({ prefixes });
      }
      for (const key of exactKeys) {
        await api.clearMetadataDraft({ key });
      }
    } catch {
      // 草稿清理失败不阻塞账号解绑主流程
    }
  }

  return plan;
}
