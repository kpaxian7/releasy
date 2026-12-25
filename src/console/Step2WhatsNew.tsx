import type { ReactNode } from "react";
import { useT } from "../i18n";
import type { ConsoleUiState, LocaleStatus } from "./bindings";
import { EntryField } from "./EntryField";
import { specOf, type UnifiedFieldSpec } from "./fields";
import { getEntryValue, type BindingMode, type EntryTarget, type MetadataPair } from "./unified";
import { charLength } from "../utils/validation";

/**
 * 步骤 02 · 更新内容：
 * 更新说明 Entry（同步态 AS/GP 双计数，GP 超 500 警告引导分端）。
 */

interface Step2WhatsNewProps {
  pair: MetadataPair;
  mode: BindingMode;
  ui: ConsoleUiState;
  readOnly: boolean;
  /** 按端只读 */
  readOnlyByStore: Record<"apple" | "google", boolean>;
  /** 当前步骤的按语言完成态（用于判定当前语言在本步是否仍待翻译） */
  stepLocaleStatus?: Record<string, LocaleStatus>;
  /** AS 应用的首个版本:没有更新说明,填了也不会发到 App Store */
  appleFirstVersion?: boolean;
  onEntryChange: (spec: UnifiedFieldSpec, target: EntryTarget, value: string) => void;
  onToggleSplit: (spec: UnifiedFieldSpec) => void;
  /** 多语言配置(chips+翻译全部+管理语言),内嵌在「本次更新」标题右侧 */
  localeControls?: ReactNode;
  extensionSlot?: ReactNode;
  onPrev: () => void;
  /** 有未同步到云端的改动 → 同步云端按钮显示红点 */
  unsynced: boolean;
  busy?: boolean;
  /** 同步云端:只推送本步骤(更新内容/releaseNotes)的字段 */
  onSyncCloud: () => void;
  /** 下一步:截图素材 */
  onNext: () => void;
}

export function Step2WhatsNew(props: Step2WhatsNewProps) {
  const t = useT();
  const { pair, mode, ui } = props;
  const spec = specOf("whatsnew");
  const split = ui.splitFields.includes("whatsnew");
  const pendingLocale = (props.stepLocaleStatus?.[ui.activeLocale] ?? ui.localeStatus[ui.activeLocale]) === "pending";

  const effectiveReadOnlyByStore = props.appleFirstVersion
    ? { ...props.readOnlyByStore, apple: true }
    : props.readOnlyByStore;
  const stepAllReadOnly =
    props.readOnly || (mode === "apple" && Boolean(props.appleFirstVersion));

  const activeValue = getEntryValue(pair, spec, ui.activeLocale);
  const gpOver = Boolean(pair.google) && charLength(activeValue.google) > (spec.limits?.google ?? 500);
  // 双端真正处于同步态（未分端且两端都可编辑）才引导分端;否则直接提示精简
  const inSync =
    mode === "dual" &&
    !split &&
    !props.readOnly &&
    !effectiveReadOnlyByStore.apple &&
    !effectiveReadOnlyByStore.google;
  const gpOverInSync = gpOver && inSync;
  const gpOverSingle = gpOver && !inSync;



  return (
    <>
      <div className="uc-step-scroll">
        <section className="uc-card">
          <header className="uc-card-head">
            <h3>{mode === "dual" ? t("uc.card.whatsnew") : t("uc.field.whatsnew")}</h3>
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
            <EntryField
              spec={spec}
              pair={pair}
              mode={mode}
              locale={ui.activeLocale}
              split={split}
              pendingLocale={pendingLocale}
              readOnly={props.readOnly}
              readOnlyByStore={effectiveReadOnlyByStore}
              readOnlyTipByStore={
                props.appleFirstVersion ? { apple: t("uc.wnFirstVersionTip") } : undefined
              }
              placeholderByStore={
                props.appleFirstVersion ? { apple: t("uc.wnFirstVersionPlaceholder") } : undefined
              }
              multiline
              rows={6}
              onChange={(target, value) => props.onEntryChange(spec, target, value)}
              onToggleSplit={() => props.onToggleSplit(spec)}
            />
            {props.appleFirstVersion && pair.apple ? (
              <p className="uc-entry-hint">{t("uc.wnFirstVersionHint")}</p>
            ) : null}
            {gpOverInSync ? <p className="uc-entry-hint is-warn">{t("uc.wnWarnGp")}</p> : null}
            {gpOverSingle ? <p className="uc-entry-hint is-warn">{t("uc.wnWarnGpSingle")}</p> : null}
          </div>
        </section>

        {props.extensionSlot}
      </div>

      <div className="uc-panel-footer">
        <button type="button" className="uc-ghost-button" onClick={props.onPrev}>
          {t("uc.prevStep")}
        </button>
        <div className="uc-panel-footer-group">
          {/* 只读（两端全锁，或仅 App Store 单端且为首个版本无更新说明）：「同步云端」不展示 */}
          {stepAllReadOnly ? null : (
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
