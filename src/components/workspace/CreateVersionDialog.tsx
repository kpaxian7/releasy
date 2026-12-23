import { useEffect, useState } from "react";
import { useT } from "../../i18n";
import type { StoreKind } from "../../types";
import { useBackdropDismiss } from "../shared/useBackdropDismiss";

/** 新建 / 重命名版本弹窗的状态（非空联合）。从 App.tsx 抽出，行为不变。 */
export type CreateVersionPrompt =
  | { mode: "create"; store?: StoreKind; suggested: string; error?: string }
  | { mode: "rename"; store: StoreKind; versionId: string; original: string; error?: string };

interface CreateVersionDialogProps {
  prompt: CreateVersionPrompt;
  input: string;
  /** 提交进行中（create/rename 任一），用于禁用按钮与切换文案。 */
  submitting: boolean;
  /** 提供「同时新建两端版本」选项（默认不勾选,建哪一端由打开弹窗的页签决定）。仅两端都已发布（都没有可编辑版本）时由外层置 true。 */
  dualOffer?: boolean;
  onInputChange: (value: string) => void;
  onCancel: () => void;
  onSubmit: (opts?: { dual?: boolean }) => void;
}

export function CreateVersionDialog({
  prompt,
  input,
  submitting,
  dualOffer,
  onInputChange,
  onCancel,
  onSubmit
}: CreateVersionDialogProps) {
  const t = useT();
  const backdrop = useBackdropDismiss(() => {
    if (!submitting) onCancel();
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !submitting) onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel, submitting]);
  // 默认不勾选:曾默认勾选,导致在 Google Play 页签点「创建新发布」也先建了 App Store 版本
  const [dual, setDual] = useState(false);
  const showDual = Boolean(dualOffer) && prompt.mode === "create";
  const createBoth = showDual && dual;
  const isGoogle = prompt.mode === "create" && prompt.store === "google";
  const submit = () => onSubmit(showDual ? { dual } : undefined);
  const title =
    prompt.mode === "rename"
      ? t("dialog.renameVersionTitle")
      : createBoth
        ? t("dialog.createBothVersionsTitle")
        : isGoogle
          ? t("dialog.createGoogleVersionTitle")
          : t("dialog.createVersionTitle");
  const subtitle =
    prompt.mode === "rename"
      ? t("dialog.renameVersionSubtitle", { current: prompt.original || "—" })
      : createBoth
        ? t("dialog.createBothEndsHint")
        : isGoogle
          ? t("dialog.createGoogleVersionSubtitle")
          : t("dialog.createVersionSubtitle");
  return (
    <div className="modal-overlay" role="dialog" aria-modal="true" {...backdrop}>
      <div className="modal" onClick={(event) => event.stopPropagation()}>
        <header className="modal-head">
          <strong>{title}</strong>
          <span>{subtitle}</span>
        </header>
        <div className="modal-body">
          <label className="modal-field">
            <span>{t("dialog.createVersionLabel")}</span>
            <input
              autoFocus
              value={input}
              placeholder={prompt.mode === "create" ? prompt.suggested || "1.0.0" : "1.0.0"}
              onChange={(event) => onInputChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing && !submitting) {
                  event.preventDefault();
                  submit();
                }
              }}
            />
          </label>
          {showDual && (
            <label className="modal-check">
              <input
                type="checkbox"
                checked={dual}
                disabled={submitting}
                onChange={() => setDual((v) => !v)}
              />
              <span className="modal-check-text">
                <strong>{t("dialog.createBothEnds")}</strong>
                <small>{t("dialog.createBothEndsHint")}</small>
              </span>
            </label>
          )}
          {prompt.error && <div className="modal-error">{prompt.error}</div>}
        </div>
        <div className="modal-actions">
          <button className="secondary" disabled={submitting} onClick={onCancel}>
            {t("common.cancel")}
          </button>
          <button className="primary" disabled={submitting} onClick={submit}>
            {prompt.mode === "rename"
              ? submitting
                ? t("dialog.renameVersionSubmitting")
                : t("dialog.renameVersionSubmit")
              : submitting
                ? t("dialog.createVersionSubmitting")
                : t("dialog.createVersionSubmit")}
          </button>
        </div>
      </div>
    </div>
  );
}
