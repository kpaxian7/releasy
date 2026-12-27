import { APPLE_FIELD_LIMITS, GOOGLE_FIELD_LIMITS } from "../../shared/limits.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { bindingEnd, defaultConsoleUiState, loadBindingUi, saveBindingUi, type LocaleStatus } from "../console/bindings";
import { strictLimit, UNIFIED_FIELDS, type UnifiedFieldKey, type UnifiedFieldSpec } from "../console/fields";
import { localeNameOf, type LocaleProgress } from "../console/LocaleDialog";
import {
  getEntryValue,
  seedStoreFromExisting,
  setEntryValue,
  unsplitEntry,
  type EntryTarget,
  type MetadataPair
} from "../console/unified";
import { useT, type UiLanguage } from "../i18n";
import type { MetadataLocale, StoreKind } from "../types";
import { charLength } from "../utils/validation";
import { baseLanguageOf, clampTranslated } from "./helpers";
import type { AppBindingsActions } from "./useAppBindings";
import type { ReleaseStoreState } from "./useReleaseStoreState";
import type { ShotsDraftStore } from "./useShotsDraftStore";
import type { StatusBridge } from "./useStatusBridge";

const appApi = window.releasy;

interface UseConsoleLocalesDeps {
  uiLanguage: UiLanguage;
  release: ReleaseStoreState;
  bindingActions: AppBindingsActions;
  shotsDraft: ShotsDraftStore;
  status: StatusBridge;
}

const emptyLocalePack = (): MetadataLocale => ({
  appName: "",
  subtitle: "",
  promotionalText: "",
  description: "",
  keywords: "",
  releaseNotes: "",
  websiteUrl: "",
  supportUrl: "",
  privacyUrl: "",
  privacyChoicesUrl: ""
});

/**
 * 统一工作台 SSOT 文案编辑、语言集管理与按步 AI 翻译：
 * - 绑定界面状态（分端标记 / 统一语言集 / 翻译基线）落盘与退出冲刷；
 * - 远端语言列表对账与双端差异字段自动分端（auto-split）；
 * - 补绑完成后已有端内容合并（pendingSeedRef）；
 * - 按步骤隔离（步骤 01 基础信息 / 步骤 02 更新说明）的并发 AI 翻译与漂移红点检测。
 */
export function useConsoleLocales({
  uiLanguage,
  release,
  bindingActions,
  shotsDraft,
  status
}: UseConsoleLocalesDeps) {
  const t = useT();
  const {
    workspace,
    activeBindingId,
    activeBindingIdRef,
    activeBinding,
    consoleUi,
    setConsoleUi,
    consoleUiRef,
    ucDivergenceKeyRef,
    metadata,
    setMetadata,
    metadataRef,
    versionsRef,
    selectedVersionIds,
    selectedVersionIdsRef,
    setPendingRemoteDeletes,
    setPendingRemoteOrders,
    consoleBootLoading,
    loadedVersionIdRef,
    ucReadOnlyByStore,
    ucAppleFirstVersion,
    metadataPair,
    ucPresentStores,
    ucReadOnly
  } = release;
  const { pendingSeedRef } = bindingActions;
  const { setLocalShots } = shotsDraft;
  const { showUcToast } = status;

  const [bindingUiLoadedFor, setBindingUiLoadedFor] = useState("");
  const [localeDialogOpen, setLocaleDialogOpen] = useState(false);
  const [ucTranslating, setUcTranslating] = useState(false);
  const [ucTranslateProgress, setUcTranslateProgress] = useState<{ done: number; total: number } | null>(null);
  const ucTranslateCancelRef = useRef(false);
  const ucLocaleResetDoneRef = useRef("");

  const isStep1LocaleReady = useCallback(
    (code: string, pair: MetadataPair = metadataPair): boolean =>
      (["apple", "google"] as StoreKind[]).every((store) => {
        const meta = pair[store];
        if (!meta) return true;
        const isPrimaryOnStore = code === meta.defaultLocale;
        const data = isPrimaryOnStore ? meta.primary : meta.translations?.[code];
        if (ucReadOnlyByStore[store]) {
          return true;
        }
        // 非用户显式新增、仅存在于另一端的远端语言，且本端尚未建立该语言包时，不强求本端必填
        if (!data) {
          return !(consoleUiRef.current?.addedLocales || []).includes(code);
        }
        if (store === "apple") {
          const nameLen = charLength(data.appName);
          const descLen = charLength(data.description);
          const kwLen = charLength(data.keywords);
          const subLen = charLength(data.subtitle);
          const promoLen = charLength(data.promotionalText);
          return (
            Boolean(data.appName.trim()) &&
            nameLen <= APPLE_FIELD_LIMITS.appName &&
            Boolean(data.description.trim()) &&
            descLen <= APPLE_FIELD_LIMITS.description &&
            Boolean(data.keywords.trim()) &&
            kwLen <= APPLE_FIELD_LIMITS.keywords &&
            subLen <= APPLE_FIELD_LIMITS.subtitle &&
            promoLen <= APPLE_FIELD_LIMITS.promotionalText
          );
        }
        const nameLen = charLength(data.appName);
        const shortLen = charLength(data.subtitle);
        const descLen = charLength(data.description);
        return (
          Boolean(data.appName.trim()) &&
          nameLen <= GOOGLE_FIELD_LIMITS.appName &&
          Boolean(data.subtitle.trim()) &&
          shortLen <= GOOGLE_FIELD_LIMITS.shortDescription &&
          Boolean(data.description.trim()) &&
          descLen <= GOOGLE_FIELD_LIMITS.description
        );
      }),
    [consoleUiRef, metadataPair, ucReadOnlyByStore]
  );

  const isStep2LocaleReady = useCallback(
    (code: string, pair: MetadataPair = metadataPair): boolean =>
      (["apple", "google"] as StoreKind[]).every((store) => {
        const meta = pair[store];
        if (!meta) return true;
        if (store === "apple" && ucAppleFirstVersion) return true;
        if (ucReadOnlyByStore[store]) return true;
        const isPrimaryOnStore = code === meta.defaultLocale;
        const data = isPrimaryOnStore ? meta.primary : meta.translations?.[code];
        if (!data) {
          return !(consoleUiRef.current?.addedLocales || []).includes(code);
        }
        const notes = data.releaseNotes || "";
        const limit = store === "apple" ? APPLE_FIELD_LIMITS.releaseNotes : GOOGLE_FIELD_LIMITS.releaseNotes;
        return Boolean(notes.trim()) && charLength(notes) <= limit;
      }),
    [consoleUiRef, metadataPair, ucAppleFirstVersion, ucReadOnlyByStore]
  );

  const localeStatusByStep = useMemo((): Record<1 | 2, Record<string, LocaleStatus>> => {
    if (!consoleUi) return { 1: {}, 2: {} };
    const primary =
      consoleUi.locales.find((code) => consoleUi.localeStatus[code] === "source") ||
      (metadataPair.apple || metadataPair.google)?.defaultLocale ||
      "zh-CN";
    const step1: Record<string, LocaleStatus> = {};
    const step2: Record<string, LocaleStatus> = {};
    for (const code of consoleUi.locales) {
      if (code === primary || consoleUi.localeStatus[code] === "source") {
        step1[code] = "source";
        step2[code] = "source";
      } else {
        step1[code] = isStep1LocaleReady(code) ? "done" : "pending";
        step2[code] = isStep2LocaleReady(code) ? "done" : "pending";
      }
    }
    return { 1: step1, 2: step2 };
  }, [consoleUi, isStep1LocaleReady, isStep2LocaleReady, metadataPair]);

  const ucTranslateStaleByStep = useMemo((): Record<1 | 2, boolean> => {
    if (!consoleUi || !activeBinding) return { 1: false, 2: false };
    const primary =
      consoleUi.locales.find((code) => consoleUi.localeStatus[code] === "source") ||
      (metadataPair.apple || metadataPair.google)?.defaultLocale ||
      "zh-CN";
    if (!consoleUi.locales.some((code) => code !== primary)) return { 1: false, 2: false };
    const baseline = consoleUi.translationBaseline || {};
    const isStepStale = (step: 1 | 2) =>
      UNIFIED_FIELDS.some((spec) => {
        if (!spec.localized || spec.step !== step) return false;
        const editableStores = spec.stores.filter(
          (store) =>
            Boolean(metadataPair[store]) &&
            !ucReadOnlyByStore[store] &&
            !(store === "apple" && spec.key === "whatsnew" && ucAppleFirstVersion)
        );
        if (editableStores.length === 0) return false;
        const primaryEnd: StoreKind = editableStores.includes("apple") ? "apple" : editableStores[0];
        const fallbackEnd: StoreKind = primaryEnd === "apple" ? "google" : "apple";
        const vals = getEntryValue(metadataPair, spec, primary);
        const source = vals[primaryEnd].trim()
          ? vals[primaryEnd]
          : editableStores.includes(fallbackEnd)
            ? vals[fallbackEnd]
            : "";
        if (!source.trim()) return false;
        return spec.key in baseline && baseline[spec.key] !== source;
      });
    return { 1: isStepStale(1), 2: isStepStale(2) };
  }, [activeBinding, consoleUi, metadataPair, ucAppleFirstVersion, ucReadOnlyByStore]);

  const updatePair = (fn: (pair: MetadataPair) => MetadataPair) => {
    const present = { apple: Boolean(metadataPair.apple), google: Boolean(metadataPair.google) };
    setMetadata((current) => {
      const next = fn({
        apple: present.apple ? current.apple : undefined,
        google: present.google ? current.google : undefined
      });
      return {
        ...current,
        ...(next.apple ? { apple: next.apple } : {}),
        ...(next.google ? { google: next.google } : {})
      };
    });
  };

  // 绑定切换时载入其界面状态
  useEffect(() => {
    ucLocaleResetDoneRef.current = "";
    setConsoleUi(null);
    setBindingUiLoadedFor("");
    if (!activeBindingId) return;
    let cancelled = false;
    void loadBindingUi(activeBindingId)
      .then((saved) => {
        if (!cancelled) {
          setConsoleUi(saved);
          setBindingUiLoadedFor(activeBindingId);
        }
      })
      .catch(() => {
        if (!cancelled) setBindingUiLoadedFor(activeBindingId);
      });
    return () => {
      cancelled = true;
    };
  }, [activeBindingId, setConsoleUi]);

  // 元数据就绪后初始化/补全统一语言集并检测双端内容分歧
  useEffect(() => {
    if (workspace !== "unified" || !activeBinding) return;
    if (bindingUiLoadedFor !== activeBinding.id) return;
    const booting =
      (activeBinding.apple && consoleBootLoading.apple) || (activeBinding.google && consoleBootLoading.google);
    if (booting) return;
    const primary = (activeBinding.apple ? metadata.apple : metadata.google).defaultLocale;
    const union = new Set<string>([primary]);
    if (activeBinding.apple) Object.keys(metadata.apple.translations || {}).forEach((code) => union.add(code));
    if (activeBinding.google) Object.keys(metadata.google.translations || {}).forEach((code) => union.add(code));
    (["apple", "google"] as StoreKind[]).forEach((store) => {
      if (!bindingEnd(activeBinding, store)) return;
      (metadata[store].availableLanguages || []).forEach((code) => {
        if (code) union.add(code);
      });
    });

    const detectDivergedFields = (): UnifiedFieldKey[] => {
      if (!activeBinding.apple || !activeBinding.google) return [];
      const pair: MetadataPair = { apple: metadata.apple, google: metadata.google };
      const codes = Array.from(union);
      const keys: UnifiedFieldKey[] = [];
      for (const spec of UNIFIED_FIELDS) {
        if (spec.stores.length !== 2) continue;
        const diverged = (spec.localized ? codes : [primary]).some((code) => {
          const value = getEntryValue(pair, spec, code);
          return Boolean(value.apple.trim()) && Boolean(value.google.trim()) && !value.equal;
        });
        if (diverged) keys.push(spec.key);
      }
      return keys;
    };

    const firstInit = !consoleUiRef.current;
    const versionsLoaded =
      (!activeBinding.apple || Boolean(loadedVersionIdRef.current.apple)) &&
      (!activeBinding.google || Boolean(loadedVersionIdRef.current.google));
    const editableLoaded = (store: StoreKind) =>
      versionsRef.current[store].find((item) => item.id === loadedVersionIdRef.current[store])?.editable === true;
    const bothEditable =
      (!activeBinding.apple || editableLoaded("apple")) && (!activeBinding.google || editableLoaded("google"));
    const loadedKey = `${activeBinding.id}|${loadedVersionIdRef.current.apple}|${loadedVersionIdRef.current.google}|${bothEditable}`;
    const recheck = versionsLoaded && ucDivergenceKeyRef.current !== loadedKey;
    if (recheck) ucDivergenceKeyRef.current = loadedKey;
    const diverged = (firstInit || recheck) && bothEditable ? detectDivergedFields() : [];
    const alreadySplit = new Set(consoleUiRef.current?.splitFields || []);
    const autoSplit = diverged.filter((key) => !alreadySplit.has(key));
    if (autoSplit.length > 0) {
      showUcToast(t("uc.toastAutoSplit", { count: autoSplit.length }));
    }

    const presentInAllEnds = (code: string) =>
      (["apple", "google"] as StoreKind[]).every((store) => {
        if (!bindingEnd(activeBinding, store)) return true;
        const meta = metadata[store];
        return code === meta.defaultLocale || Boolean(meta.translations[code]);
      });
    const filledInAllEnds = (code: string) => {
      const currentPair: MetadataPair = {
        apple: activeBinding.apple ? metadata.apple : undefined,
        google: activeBinding.google ? metadata.google : undefined
      };
      return isStep1LocaleReady(code, currentPair) && isStep2LocaleReady(code, currentPair);
    };

    // 若用户此前在某端锁定时新增过统一语言（addedLocales），待该端切换/新建为可编辑版本后自动补建语言骨架并镜像共享文案
    const userAdded = consoleUiRef.current?.addedLocales || [];
    if (userAdded.length > 0) {
      (["apple", "google"] as StoreKind[]).forEach((store) => {
        if (!bindingEnd(activeBinding, store) || !editableLoaded(store)) return;
        const meta = metadata[store];
        const missingCodes = userAdded.filter(
          (code) =>
            code &&
            code !== meta.defaultLocale &&
            !meta.translations?.[code] &&
            !(meta.removedLocales || []).includes(code)
        );
        if (missingCodes.length === 0) return;
        const other: StoreKind = store === "apple" ? "google" : "apple";
        const otherMeta = bindingEnd(activeBinding, other) ? metadata[other] : undefined;
        const splitSet = new Set(consoleUiRef.current?.splitFields || []);
        setMetadata((current) => {
          const curMeta = current[store];
          let nextTranslations = { ...curMeta.translations };
          let available = [...(curMeta.availableLanguages || [])];
          let changed = false;
          for (const code of missingCodes) {
            if (code === curMeta.defaultLocale || nextTranslations[code]) continue;
            const otherData =
              otherMeta && (code === otherMeta.defaultLocale ? otherMeta.primary : otherMeta.translations?.[code]);
            const seed: MetadataLocale = {
              ...emptyLocalePack(),
              appName: !splitSet.has("appName") && otherData?.appName ? otherData.appName : "",
              description: !splitSet.has("desc") && otherData?.description ? otherData.description : "",
              releaseNotes:
                !(store === "apple" && ucAppleFirstVersion) && !splitSet.has("whatsnew") && otherData?.releaseNotes
                  ? otherData.releaseNotes
                  : "",
              websiteUrl: curMeta.websiteUrl || curMeta.primary.websiteUrl || "",
              supportUrl: curMeta.supportUrl || curMeta.primary.supportUrl || "",
              privacyUrl: curMeta.privacyUrl || curMeta.primary.privacyUrl || "",
              privacyChoicesUrl: curMeta.privacyChoicesUrl || curMeta.primary.privacyChoicesUrl || ""
            };
            nextTranslations = { ...nextTranslations, [code]: seed };
            if (!available.includes(code)) available = [...available, code];
            changed = true;
          }
          if (!changed) return current;
          return {
            ...current,
            [store]: {
              ...curMeta,
              translations: nextTranslations,
              availableLanguages: available
            }
          };
        });
      });
    }

    const resetActiveLocale = ucLocaleResetDoneRef.current !== activeBinding.id;
    if (resetActiveLocale) ucLocaleResetDoneRef.current = activeBinding.id;
    setConsoleUi((current) => {
      const base = current ?? { ...defaultConsoleUiState(primary), splitFields: autoSplit };
      const savedSource = Object.keys(base.localeStatus).find((code) => base.localeStatus[code] === "source");
      let baseLocales = base.locales;
      const localeStatus = { ...base.localeStatus };
      let statusChanged = false;
      if (savedSource && savedSource !== primary) {
        if (union.has(savedSource)) {
          localeStatus[savedSource] = presentInAllEnds(savedSource) ? "done" : "pending";
        } else {
          delete localeStatus[savedSource];
          baseLocales = baseLocales.filter((code) => code !== savedSource);
        }
        localeStatus[primary] = "source";
        statusChanged = true;
      }
      const merged = Array.from(new Set([...baseLocales, ...union]));
      const sameLocales = current && merged.length === base.locales.length && baseLocales === base.locales;
      const splitFields =
        current && autoSplit.length ? Array.from(new Set([...base.splitFields, ...autoSplit])) : base.splitFields;
      const splitChanged = splitFields !== base.splitFields;
      for (const code of merged) {
        if (!localeStatus[code]) {
          localeStatus[code] = code === primary ? "source" : presentInAllEnds(code) ? "done" : "pending";
          statusChanged = true;
        } else if (recheck && localeStatus[code] === "pending" && filledInAllEnds(code)) {
          localeStatus[code] = "done";
          statusChanged = true;
        }
      }
      const nextActive = resetActiveLocale || !merged.includes(base.activeLocale) ? primary : base.activeLocale;
      if (sameLocales && !statusChanged && !splitChanged && nextActive === base.activeLocale) return current;
      return { ...base, locales: merged, localeStatus, activeLocale: nextActive, splitFields };
    });
  }, [
    activeBinding,
    bindingUiLoadedFor,
    consoleBootLoading,
    consoleUiRef,
    isStep1LocaleReady,
    isStep2LocaleReady,
    loadedVersionIdRef,
    metadata,
    setConsoleUi,
    setMetadata,
    showUcToast,
    t,
    ucAppleFirstVersion,
    ucDivergenceKeyRef,
    versionsRef,
    workspace
  ]);

  // 界面状态随改动防抖落盘
  useEffect(() => {
    if (!activeBindingId || !consoleUi) return;
    const handle = window.setTimeout(() => {
      void saveBindingUi(activeBindingId, consoleUi);
    }, 400);
    return () => window.clearTimeout(handle);
  }, [activeBindingId, consoleUi]);

  // 切换/退出绑定时冲刷最后一次未落盘的界面状态
  useEffect(() => {
    if (!activeBindingId) return;
    const id = activeBindingId;
    return () => {
      if (consoleUiRef.current) void saveBindingUi(id, consoleUiRef.current);
    };
  }, [activeBindingId, consoleUiRef]);

  // 补绑合并（spec 步骤 00-A）
  useEffect(() => {
    if (!activeBinding || !consoleUi) return;
    const seed = pendingSeedRef.current[activeBinding.id];
    if (!seed) return;
    if (consoleBootLoading.apple || consoleBootLoading.google) return;
    if (!metadataPair.apple || !metadataPair.google) return;
    if (
      loadedVersionIdRef.current.apple !== selectedVersionIds.apple ||
      loadedVersionIdRef.current.google !== selectedVersionIds.google
    ) {
      return;
    }
    delete pendingSeedRef.current[activeBinding.id];
    if (ucReadOnlyByStore[seed.to]) return;
    const locales = consoleUi.locales;
    const present = { apple: Boolean(metadataPair.apple), google: Boolean(metadataPair.google) };
    setMetadata((current) => {
      const next = seedStoreFromExisting(
        {
          apple: present.apple ? current.apple : undefined,
          google: present.google ? current.google : undefined
        },
        UNIFIED_FIELDS,
        seed.from,
        seed.to,
        locales
      );
      return {
        ...current,
        ...(next.apple ? { apple: next.apple } : {}),
        ...(next.google ? { google: next.google } : {})
      };
    });
    showUcToast(t("uc.toastSeeded"), "success");
  }, [
    activeBinding,
    consoleBootLoading,
    consoleUi,
    loadedVersionIdRef,
    metadataPair,
    pendingSeedRef,
    selectedVersionIds,
    setMetadata,
    showUcToast,
    t,
    ucReadOnlyByStore
  ]);

  const handleEntryChange = (spec: UnifiedFieldSpec, target: EntryTarget, value: string) => {
    if (!consoleUi) return;
    const locale = consoleUi.activeLocale;
    const applyEdit = (pair: MetadataPair): MetadataPair => {
      if (target === "sync") {
        let next = pair;
        (["apple", "google"] as StoreKind[]).forEach((store) => {
          if (ucReadOnlyByStore[store]) return;
          next = setEntryValue(next, spec, locale, store, value);
        });
        return next;
      }
      if (ucReadOnlyByStore[target]) return pair;
      return setEntryValue(pair, spec, locale, target, value);
    };
    const previewPair = applyEdit(metadataPair);
    updatePair(applyEdit);
    if (
      spec.localized &&
      value.trim() &&
      consoleUi.localeStatus[locale] === "pending" &&
      isStep1LocaleReady(locale, previewPair) &&
      isStep2LocaleReady(locale, previewPair)
    ) {
      setConsoleUi({
        ...consoleUi,
        localeStatus: { ...consoleUi.localeStatus, [locale]: "done" }
      });
    }
  };

  const handleToggleSplit = (spec: UnifiedFieldSpec) => {
    if (!consoleUi) return;
    const splitting = !consoleUi.splitFields.includes(spec.key);
    if (splitting) {
      setConsoleUi({ ...consoleUi, splitFields: [...consoleUi.splitFields, spec.key] });
      showUcToast(t("uc.toastSplit"));
      return;
    }
    if (ucReadOnlyByStore.google || ucReadOnlyByStore.apple) {
      showUcToast(t("uc.toastGpLocked"));
      return;
    }
    const locales = consoleUi.locales;
    updatePair((pair) => unsplitEntry(pair, spec, locales));
    setConsoleUi({
      ...consoleUi,
      splitFields: consoleUi.splitFields.filter((key) => key !== spec.key)
    });
    showUcToast(t("uc.toastUnsplit"));
  };

  const addLocaleToStore = (store: StoreKind, code: string) => {
    setMetadata((current) => {
      const meta = current[store];
      if (code === meta.defaultLocale || meta.translations[code]) return current;
      const available = meta.availableLanguages || [];
      const seed: MetadataLocale = {
        ...emptyLocalePack(),
        websiteUrl: meta.websiteUrl || meta.primary.websiteUrl || "",
        supportUrl: meta.supportUrl || meta.primary.supportUrl || "",
        privacyUrl: meta.privacyUrl || meta.primary.privacyUrl || "",
        privacyChoicesUrl: meta.privacyChoicesUrl || meta.primary.privacyChoicesUrl || ""
      };
      return {
        ...current,
        [store]: {
          ...meta,
          translations: { ...meta.translations, [code]: seed },
          availableLanguages: available.includes(code) ? available : [...available, code],
          removedLocales: (meta.removedLocales || []).filter((item) => item !== code)
        }
      };
    });
  };

  const removeLocaleFromStore = (store: StoreKind, code: string) => {
    setMetadata((current) => {
      const meta = current[store];
      if (code === meta.defaultLocale) return current;
      const translations = { ...meta.translations };
      delete translations[code];
      const nextRemoved = Array.from(new Set([...(meta.removedLocales || []), code]));
      return {
        ...current,
        [store]: {
          ...meta,
          translations,
          availableLanguages: (meta.availableLanguages || []).filter((item) => item !== code),
          removedLocales: nextRemoved
        }
      };
    });
  };

  const handleAddUnifiedLocale = (code: string) => {
    if (!consoleUi || !activeBinding || ucReadOnly || consoleUi.locales.includes(code)) return;
    (["apple", "google"] as StoreKind[]).forEach((store) => {
      if (bindingEnd(activeBinding, store) && !ucReadOnlyByStore[store]) addLocaleToStore(store, code);
    });
    const nextAdded = Array.from(new Set([...(consoleUi.addedLocales || []), code]));
    setConsoleUi({
      ...consoleUi,
      locales: [...consoleUi.locales, code],
      addedLocales: nextAdded,
      localeStatus: { ...consoleUi.localeStatus, [code]: "pending" }
    });
    showUcToast(t("uc.toastLocaleAdded", { name: localeNameOf(code, uiLanguage) }));
  };

  const handleRemoveUnifiedLocale = (code: string) => {
    if (!consoleUi || !activeBinding || ucReadOnly) return;
    const primary = consoleUi.locales.find((item) => consoleUi.localeStatus[item] === "source");
    if (!primary || code === primary) return;
    if (
      (["apple", "google"] as StoreKind[]).some((store) => {
        if (!bindingEnd(activeBinding, store)) return false;
        const meta = metadata[store];
        if (meta.defaultLocale === code) return true;
        return (
          ucReadOnlyByStore[store] &&
          (Boolean(meta.translations[code]) || (meta.availableLanguages || []).includes(code))
        );
      })
    ) {
      showUcToast(t("uc.toastGpLocked"));
      return;
    }
    (["apple", "google"] as StoreKind[]).forEach((store) => {
      if (bindingEnd(activeBinding, store) && !ucReadOnlyByStore[store]) removeLocaleFromStore(store, code);
    });
    const nextStatus = { ...consoleUi.localeStatus };
    delete nextStatus[code];
    const nextAdded = (consoleUi.addedLocales || []).filter((item) => item !== code);
    setConsoleUi({
      ...consoleUi,
      locales: consoleUi.locales.filter((item) => item !== code),
      addedLocales: nextAdded,
      localeStatus: nextStatus,
      activeLocale: consoleUi.activeLocale === code ? primary : consoleUi.activeLocale
    });
    const normRemoved = code.toLowerCase().replace(/_/g, "-");
    setLocalShots((current) => {
      const queueStore: StoreKind = activeBinding.apple ? "apple" : "google";
      return {
        ...current,
        [queueStore]: current[queueStore].filter(
          (shot) => (shot.locale || "").toLowerCase().replace(/_/g, "-") !== normRemoved
        )
      };
    });
    setPendingRemoteDeletes((current) => ({
      apple: current.apple.filter((asset) => (asset.locale || "").toLowerCase().replace(/_/g, "-") !== normRemoved),
      google: current.google.filter((asset) => (asset.locale || "").toLowerCase().replace(/_/g, "-") !== normRemoved)
    }));
    setPendingRemoteOrders((current) => {
      const filterOrders = (orders: Record<string, (typeof current.apple)[string]>) =>
        Object.fromEntries(
          Object.entries(orders).filter(([orderKey]) => !orderKey.toLowerCase().endsWith(`|${normRemoved}`))
        );
      return {
        apple: filterOrders(current.apple),
        google: filterOrders(current.google)
      };
    });
    showUcToast(t("uc.toastLocaleRemoved", { name: localeNameOf(code, uiLanguage) }));
  };

  const cancelTranslate = () => {
    ucTranslateCancelRef.current = true;
  };

  const translateUnified = async (opts?: { step?: 1 | 2; targetCodes?: string[] }) => {
    if (!consoleUi || !activeBinding || ucTranslating) return;
    const targetStep = opts?.step;
    const primary =
      consoleUi.locales.find((code) => consoleUi.localeStatus[code] === "source") ||
      (metadataPair.apple || metadataPair.google)?.defaultLocale ||
      "zh-CN";
    const targets = (opts?.targetCodes ?? consoleUi.locales).filter((code) => code !== primary);
    if (targets.length === 0) {
      showUcToast(t("uc.toastAllReady"));
      return;
    }
    const primaryBase = baseLanguageOf(primary);
    const sameBaseTargets = targets.filter((code) => baseLanguageOf(code) === primaryBase);
    const groups = new Map<string, string[]>();
    for (const code of targets) {
      const key = baseLanguageOf(code);
      if (key === primaryBase) continue;
      const group = groups.get(key);
      if (group) group.push(code);
      else groups.set(key, [code]);
    }
    const groupEntries = Array.from(groups.entries());
    const OUTPUT_BUDGET = 12000;
    const batchSizeFor = (len: number) => Math.max(1, Math.min(12, Math.floor(OUTPUT_BUDGET / Math.max(1, len))));
    const splitKeys = new Set(consoleUi.splitFields);
    const plan = UNIFIED_FIELDS.filter(
      (spec) => spec.localized && (targetStep === undefined || spec.step === targetStep)
    )
      .flatMap((spec) => {
        const editableStores = spec.stores.filter(
          (store) =>
            Boolean(metadataPair[store]) &&
            !ucReadOnlyByStore[store] &&
            !(store === "apple" && spec.key === "whatsnew" && ucAppleFirstVersion)
        );
        if (editableStores.length === 0) return [];
        const value = getEntryValue(metadataPair, spec, primary);
        if (editableStores.length === 2 && splitKeys.has(spec.key)) {
          return [
            { spec, source: value.apple, writeTarget: "apple" as EntryTarget, baseline: true },
            { spec, source: value.google, writeTarget: "google" as EntryTarget, baseline: false }
          ];
        }
        const primaryEnd: StoreKind = editableStores.includes("apple") ? "apple" : editableStores[0];
        const fallbackEnd: StoreKind = primaryEnd === "apple" ? "google" : "apple";
        const source = value[primaryEnd].trim()
          ? value[primaryEnd]
          : editableStores.includes(fallbackEnd)
            ? value[fallbackEnd]
            : "";
        const writeTarget: EntryTarget = editableStores.length === 2 ? "sync" : editableStores[0];
        return [{ spec, source, writeTarget, baseline: true }];
      })
      .filter((item) => item.source.trim());
    if (plan.length === 0) {
      showUcToast(t("uc.toastAllReady"));
      return;
    }

    setUcTranslating(true);
    ucTranslateCancelRef.current = false;
    const startBindingId = activeBindingId;
    const startVersions = { ...selectedVersionIdsRef.current };
    let canceled = false;
    try {
      const changes: { spec: UnifiedFieldSpec; locale: string; target: EntryTarget; text: string }[] = [];
      const failedSpecs = new Set<string>();
      const failedLocales = new Set<string>();
      let failedReason = "";
      let overLimitCount = 0;

      type TranslateTask = {
        spec: UnifiedFieldSpec;
        source: string;
        writeTarget: EntryTarget;
        chunk: Array<[string, string[]]>;
      };
      const tasks: TranslateTask[] = [];
      for (const { spec, source, writeTarget } of plan) {
        for (const code of sameBaseTargets) {
          changes.push({ spec, locale: code, target: writeTarget, text: source });
        }
        const size = batchSizeFor(source.length);
        for (let i = 0; i < groupEntries.length; i += size) {
          tasks.push({ spec, source, writeTarget, chunk: groupEntries.slice(i, i + size) });
        }
      }

      const total = tasks.length;
      setUcTranslateProgress({ done: 0, total });

      let nextTask = 0;
      let done = 0;
      const CONCURRENCY = 6;
      const runOne = async (task: TranslateTask) => {
        const chunkReps = task.chunk.map(([, codes]) => codes[0]);
        const fieldLimit =
          task.writeTarget === "sync" ? strictLimit(task.spec) : task.spec.limits?.[task.writeTarget];
        const maxLength = fieldLimit && fieldLimit <= 500 ? fieldLimit : undefined;
        let result;
        try {
          result = await appApi?.translate({
            text: task.source,
            sourceLanguage: primary,
            targetLanguages: chunkReps,
            maxLength
          });
        } catch (err) {
          failedReason = err instanceof Error ? err.message : String(err);
          result = null;
        }
        if (result && !result.fallback) {
          for (const [, codes] of task.chunk) {
            const translated = result.translations?.[codes[0]];
            if (!translated) {
              failedSpecs.add(task.spec.key);
              for (const code of codes) failedLocales.add(code);
              continue;
            }
            const clamped = clampTranslated(task.spec, translated);
            if (maxLength && charLength(clamped) > maxLength) {
              overLimitCount += codes.length;
            }
            for (const code of codes) {
              changes.push({ spec: task.spec, locale: code, target: task.writeTarget, text: clamped });
            }
          }
        } else {
          failedReason = result?.reason || failedReason || t("status.operationFailed");
          failedSpecs.add(task.spec.key);
          for (const [, codes] of task.chunk) {
            for (const code of codes) failedLocales.add(code);
          }
        }
      };

      const worker = async () => {
        while (true) {
          if (ucTranslateCancelRef.current) {
            canceled = true;
            return;
          }
          const task = tasks[nextTask++];
          if (!task) return;
          await runOne(task);
          done += 1;
          setUcTranslateProgress({ done, total });
        }
      };
      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, tasks.length) }, () => worker()));

      const syncedKeys = new Set(plan.map((item) => item.spec.key).filter((key) => !failedSpecs.has(key)));

      if (canceled) {
        showUcToast(t("uc.toastTranslateStopped"));
        return;
      }
      if (
        activeBindingIdRef.current !== startBindingId ||
        selectedVersionIdsRef.current.apple !== startVersions.apple ||
        selectedVersionIdsRef.current.google !== startVersions.google
      ) {
        showUcToast(t("uc.toastTranslateCanceled"));
        return;
      }

      const writtenCodes = new Set<string>();
      const lockSnapshot = { ...ucReadOnlyByStore };
      const shouldSkipStoreField = (
        basePair: MetadataPair,
        store: StoreKind,
        spec: UnifiedFieldSpec,
        locale: string
      ) => {
        if (lockSnapshot[store]) return true;
        // 双端主语言不同时（如 AS 主语言 en-US、GP 主语言 zh-CN）：若另一端该字段已有人工原文则保护不覆盖，为空则允许翻译自动补齐
        if (locale !== primary && basePair[store]?.defaultLocale === locale) {
          return Boolean(getEntryValue(basePair, spec, locale)[store].trim());
        }
        return false;
      };
      const applyChangesToPair = (basePair: MetadataPair): MetadataPair => {
        let pair = basePair;
        for (const change of changes) {
          if (change.target === "sync") {
            for (const store of change.spec.stores) {
              if (shouldSkipStoreField(pair, store, change.spec, change.locale)) continue;
              pair = setEntryValue(pair, change.spec, change.locale, store, change.text);
            }
          } else {
            if (shouldSkipStoreField(pair, change.target, change.spec, change.locale)) continue;
            pair = setEntryValue(pair, change.spec, change.locale, change.target, change.text);
          }
        }
        return pair;
      };

      let previewAfterPair: MetadataPair = {
        apple: activeBinding?.apple ? metadataRef.current.apple : undefined,
        google: activeBinding?.google ? metadataRef.current.google : undefined
      };
      if (changes.length > 0) {
        for (const change of changes) {
          if (change.target === "sync") {
            if (
              change.spec.stores.some(
                (store) =>
                  Boolean(activeBinding?.[store]) &&
                  !shouldSkipStoreField(previewAfterPair, store, change.spec, change.locale)
              )
            ) {
              writtenCodes.add(change.locale);
            }
          } else if (
            activeBinding?.[change.target] &&
            !shouldSkipStoreField(previewAfterPair, change.target, change.spec, change.locale)
          ) {
            writtenCodes.add(change.locale);
          }
        }
        previewAfterPair = applyChangesToPair(previewAfterPair);
        setMetadata((current) => {
          const pair = applyChangesToPair({
            apple: activeBinding?.apple ? current.apple : undefined,
            google: activeBinding?.google ? current.google : undefined
          });
          return {
            ...current,
            ...(pair.apple ? { apple: pair.apple } : {}),
            ...(pair.google ? { google: pair.google } : {})
          };
        });
      }

      const doneCodes = Array.from(writtenCodes).filter((code) => !failedLocales.has(code));
      if (writtenCodes.size === 0) {
        showUcToast(t("uc.toastTranslateFailed", { reason: failedReason || t("status.operationFailed") }));
        return;
      }
      const otherStepHasMissingRequired = (code: string): boolean => {
        if (targetStep === undefined) return false;
        if (targetStep === 2) return !isStep1LocaleReady(code, previewAfterPair);
        return !isStep2LocaleReady(code, previewAfterPair);
      };

      setConsoleUi((current) => {
        if (!current) return current;
        const nextStatus = { ...current.localeStatus };
        for (const code of doneCodes) {
          if (current.localeStatus[code] === "pending" && otherStepHasMissingRequired(code)) continue;
          nextStatus[code] = "done";
        }
        const nextBaseline = { ...(current.translationBaseline || {}) };
        for (const { spec, source, baseline } of plan) {
          if (baseline && syncedKeys.has(spec.key)) nextBaseline[spec.key] = source;
        }
        return { ...current, localeStatus: nextStatus, translationBaseline: nextBaseline };
      });

      const failedCount = targets.length - doneCodes.length;
      if (failedReason || failedCount > 0) {
        showUcToast(
          t("uc.toastTranslatePartial", {
            count: doneCodes.length,
            reason: failedReason || t("uc.someLangsUnsupported")
          }),
          "warning"
        );
      } else if (overLimitCount > 0) {
        showUcToast(t("uc.toastTranslatedOverLimit", { count: doneCodes.length, over: overLimitCount }), "warning");
      } else {
        showUcToast(t("uc.toastTranslated", { count: doneCodes.length }), "success");
      }
    } finally {
      setUcTranslating(false);
      setUcTranslateProgress(null);
    }
  };

  const localeProgressOf = (code: string): LocaleProgress => {
    const info = isStep1LocaleReady(code);
    const whatsnew =
      (Boolean(metadataPair.apple) || Boolean(metadataPair.google)) && isStep2LocaleReady(code);
    const normLoc = (val?: string) => (val || "").toLowerCase().replace(/_/g, "-");
    const targetNorm = normLoc(code);
    const countShotsFor = (store: StoreKind): number | null => {
      const meta = metadataPair[store];
      if (!meta?.remoteAssets) return null;
      return (meta.remoteAssets.screenshots || []).filter(
        (asset) => !/feature/i.test(asset.label || "") && normLoc(asset.locale) === targetNorm
      ).length;
    };
    const counts = ucPresentStores.map(countShotsFor);
    const shots =
      counts.length === 0 || counts.every((c) => c === null)
        ? "—"
        : counts.length === 1
          ? String(counts[0] ?? 0)
          : counts[0] === counts[1]
            ? String(counts[0] ?? 0)
            : `${counts[0] ?? "—"}/${counts[1] ?? "—"}`;
    return { info, whatsnew, shots };
  };

  return {
    localeDialogOpen,
    setLocaleDialogOpen,
    ucTranslating,
    ucTranslateProgress,
    cancelTranslate,
    ucTranslateStaleByStep,
    localeStatusByStep,
    isStep1LocaleReady,
    isStep2LocaleReady,
    handleEntryChange,
    handleToggleSplit,
    handleAddUnifiedLocale,
    handleRemoveUnifiedLocale,
    translateUnified,
    localeProgressOf
  };
}
