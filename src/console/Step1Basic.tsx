import type { ReactNode } from "react";
import { APPLE_CATEGORIES } from "../constants";
import { useT } from "../i18n";
import type { MetadataState } from "../types";
import type { ConsoleUiState } from "./bindings";
import { EntryField } from "./EntryField";
import { specOf, type UnifiedFieldKey, type UnifiedFieldSpec } from "./fields";
import type { BindingMode, EntryTarget, MetadataPair } from "./unified";

/**
 * 步骤 01 · 基础信息（spec §5）：随语言变化的文案与不随语言的配置分两张卡，
 * 全部使用 Entry 条目组件；应用分类为结构差异形态（AS 主/次分类 + GP 类别，不可合并）。
 */

interface Step1BasicProps {
  pair: MetadataPair;
  mode: BindingMode;
  ui: ConsoleUiState;
  readOnly: boolean;
  /** 按端只读:该端选中的版本不可编辑时,条目里该端的部分为只读态 */
  readOnlyByStore: Record<"apple" | "google", boolean>;
  onEntryChange: (spec: UnifiedFieldSpec, target: EntryTarget, value: string) => void;
  onToggleSplit: (spec: UnifiedFieldSpec) => void;
  onMetaPatch: (store: "apple" | "google", patch: Partial<MetadataState>) => void;
  /** 多语言配置(chips+翻译全部+管理语言),内嵌在「应用基础信息」标题右侧 */
  localeControls?: ReactNode;
  /** 有未同步到云端的改动 → 同步云端按钮显示红点 */
  unsynced: boolean;
  busy?: boolean;
  /** 同步云端:只推送本步骤(基础信息)的字段 */
  onSyncCloud: () => void;
  /** 下一步:更新内容 */
  onNext: () => void;
}

const TEXT_FIELDS_CARD1: { key: UnifiedFieldKey; multiline?: boolean }[] = [
  { key: "appName" },
  { key: "subtitle" },
  { key: "shortDesc" },
  { key: "keywords" },
  { key: "promotionalText" },
  { key: "desc", multiline: true }
];

const CONFIG_FIELDS_CARD2: UnifiedFieldKey[] = ["privacyUrl", "supportUrl", "websiteUrl", "copyright", "contactEmail", "contactPhone", "contactWebsite"];

export function Step1Basic(props: Step1BasicProps) {
  const t = useT();
  const { pair, mode, ui } = props;
  /** 分类行的只读原因(悬停气泡),与 Entry 行同口径 */
  const lockTipOf = (store: "apple" | "google"): string | undefined => {
    if (props.readOnly) return t("uc.lockedTipAll");
    return props.readOnlyByStore[store]
      ? t("uc.lockedTipStore", { store: store === "apple" ? "App Store" : "Google Play" })
      : undefined;
  };
  const pendingLocale = ui.localeStatus[ui.activeLocale] === "pending";

  const fieldVisible = (spec: UnifiedFieldSpec) =>
    mode === "dual" || spec.stores.includes(mode);

  const entryProps = (key: UnifiedFieldKey) => {
    const spec = specOf(key);
    return {
      spec,
      pair,
      mode,
      locale: ui.activeLocale,
      split: ui.splitFields.includes(key),
      pendingLocale,
      readOnly: props.readOnly,
      readOnlyByStore: props.readOnlyByStore,
      onChange: (target: EntryTarget, value: string) => props.onEntryChange(spec, target, value),
      onToggleSplit: () => props.onToggleSplit(spec)
    };
  };

  return (
    <>
      <div className="uc-step-scroll">
        <section className="uc-card">
          <header className="uc-card-head">
            <h3>{t("uc.card.basicInfo")}</h3>
            {props.localeControls ?? (
              <div className="uc-card-head-meta">
                <span className="uc-pill uc-pill-outline">
                  {t("uc.editingLocalePill", { locale: ui.activeLocale })}
                  {pendingLocale ? t("uc.editingLocalePending") : ""}
                </span>
              </div>
            )}
          </header>
          <div className="uc-card-body">
            {TEXT_FIELDS_CARD1.map((item) => {
              const spec = specOf(item.key);
              if (!fieldVisible(spec)) return null;
              return <EntryField key={item.key} {...entryProps(item.key)} multiline={item.multiline} />;
            })}
          </div>
        </section>

        <section className="uc-card">
          <header className="uc-card-head">
            <h3>{t("uc.card.categoryLinks")}</h3>
            <span className="uc-pill">{t("uc.notLocalizedPill")}</span>
          </header>
          <div className="uc-card-body">
            {/* 应用分类：结构差异 · 不可合并（spec §3.2） */}
            <div className="uc-entry">
              <div className="uc-entry-head">
                <span className="uc-entry-label">{t("uc.field.category")}</span>
                <span className="uc-entry-spacer" />
                <span
                  className={mode === "dual" ? "uc-tag uc-tag-both" : `uc-tag uc-tag-${mode}`}
                  data-tip={
                    mode === "dual"
                      ? t("uc.tagTipBoth")
                      : t("uc.tagTipSingle", { store: mode === "apple" ? "App Store" : "Google Play" })
                  }
                >
                  {mode === "dual" ? t("uc.tagBoth") : mode === "apple" ? "App Store" : "Google Play"}
                </span>
              </div>
              {pair.apple ? (
                <>
                  <div className="uc-entry-row" data-tip={lockTipOf("apple")}>
                    <span className="uc-entry-rail">{t("uc.railAsPrimary")}</span>
                    <select
                      className="uc-bare"
                      value={pair.apple.primaryCategoryId || ""}
                      disabled={props.readOnly || props.readOnlyByStore.apple}
                      onChange={(event) => {
                        const nextPrimary = event.target.value;
                        const patch: Partial<MetadataState> = { primaryCategoryId: nextPrimary };
                        if (nextPrimary && nextPrimary === pair.apple?.secondaryCategoryId) {
                          patch.secondaryCategoryId = "";
                        }
                        props.onMetaPatch("apple", patch);
                      }}
                    >
                      <option value="">{t("uc.categoryPlaceholder")}</option>
                      {pair.apple.primaryCategoryId &&
                      !APPLE_CATEGORIES.some((item) => item.id === pair.apple?.primaryCategoryId) ? (
                        <option value={pair.apple.primaryCategoryId}>{pair.apple.primaryCategoryId}</option>
                      ) : null}
                      {APPLE_CATEGORIES.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.label}
                        </option>
                      ))}
                    </select>
                    <span className="uc-entry-count" />
                  </div>
                  <div className="uc-entry-row" data-tip={lockTipOf("apple")}>
                    <span className="uc-entry-rail">{t("uc.railAsSecondary")}</span>
                    <select
                      className="uc-bare"
                      value={pair.apple.secondaryCategoryId || ""}
                      disabled={props.readOnly || props.readOnlyByStore.apple}
                      onChange={(event) => props.onMetaPatch("apple", { secondaryCategoryId: event.target.value })}
                    >
                      <option value="">{t("uc.categoryNone")}</option>
                      {pair.apple.secondaryCategoryId &&
                      !APPLE_CATEGORIES.some((item) => item.id === pair.apple?.secondaryCategoryId) ? (
                        <option value={pair.apple.secondaryCategoryId}>{pair.apple.secondaryCategoryId}</option>
                      ) : null}
                      {APPLE_CATEGORIES.map((item) => (
                        <option
                          key={item.id}
                          value={item.id}
                          disabled={Boolean(pair.apple?.primaryCategoryId && item.id === pair.apple.primaryCategoryId)}
                        >
                          {item.label}
                        </option>
                      ))}
                    </select>
                    <span className="uc-entry-count" />
                  </div>
                </>
              ) : null}
              {/* GP 类别无公开 API(读写都没有)→ 始终只读,仅展示;悬停说明原因。 */}
              {pair.google ? (
                <div className="uc-entry-row" data-tip={t("uc.gpCategoryNoApiTip")}>
                  <span className="uc-entry-rail">{t("uc.railGpCategory")}</span>
                  <input
                    className="uc-bare"
                    type="text"
                    value={pair.google.category || ""}
                    readOnly
                    placeholder={t("uc.gpCategoryPlaceholder")}
                  />
                  <span className="uc-entry-count" />
                </div>
              ) : null}
            </div>

            {CONFIG_FIELDS_CARD2.map((key) => {
              const spec = specOf(key);
              if (!fieldVisible(spec)) return null;
              return <EntryField key={key} {...entryProps(key)} />;
            })}
            {mode === "dual" ? (
              <p className="uc-card-note">{t("uc.privacyGpManualNote")}</p>
            ) : null}
          </div>
        </section>
      </div>

      <div className="uc-panel-footer">
        <div className="uc-panel-footer-group uc-panel-footer-right">
          {/* 只读（两端全锁）：「同步云端」整体不展示 */}
          {props.readOnly ? null : (
            <button
              type="button"
              className="uc-primary-button"
              disabled={props.busy}
              onClick={props.onSyncCloud}
            >
              {t("uc.syncCloud")}
              {props.unsynced ? <span className="unsynced-dot" /> : null}
            </button>
          )}
          <button type="button" className="uc-ghost-button" onClick={props.onNext}>
            {t("uc.nextStep")}
          </button>
        </div>
      </div>
    </>
  );
}
