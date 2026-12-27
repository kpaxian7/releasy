import { useEffect, useMemo, useState } from "react";
import { Search, Settings2, Trash2, X } from "lucide-react";
import { getLocaleDisplayName } from "../../shared/locales.js";
import { languages } from "../constants";
import { useI18n } from "../i18n";
import type { LocaleStatus } from "./bindings";
import { useBackdropDismiss } from "../components/shared/useBackdropDismiss";

/**
 * 管理语言弹窗（全局唯一）：
 * 上半区已添加（每行含三步骤完成度，主语言不可删），下半区搜索 + 语言池 chips。
 */

export interface LocaleProgress {
  /** 步骤 01 基础信息是否就绪 */
  info: boolean;
  /** 步骤 02 更新说明是否就绪 */
  whatsnew: boolean;
  /** 步骤 03 截图（如 "5/5"；未接入时为 "—"） */
  shots: string;
}

interface LocaleDialogProps {
  open: boolean;
  locales: string[];
  status: Record<string, LocaleStatus>;
  primary: string;
  progressOf: (code: string) => LocaleProgress;
  /** 只读（两端选中版本都不可编辑）：禁用增删语言,仅可查看语言列表与完成度。 */
  readOnly?: boolean;
  /** 不可删除的语言(各端自己的主语言,删了会在一端丢内容后又被对账找回) */
  protectedCodes?: string[];
  onAdd: (code: string) => void;
  onRemove: (code: string) => void;
  onClose: () => void;
}

/** 语言显示名:中文界面用内置中文名,英文界面用 Intl 的英文名(曾在英文界面也显示中文名)。 */
export function localeNameOf(code: string, uiLanguage: string = "zh-CN"): string {
  return getLocaleDisplayName(code, uiLanguage);
}

export function LocaleDialog(props: LocaleDialogProps) {
  const { t, language } = useI18n();
  const [filter, setFilter] = useState("");
  const protectedCodes = new Set(props.protectedCodes || []);

  const pool = useMemo(() => {
    const keyword = filter.trim().toLowerCase();
    return languages
      .filter((item) => !props.locales.includes(item.code))
      .map((item) => ({ code: item.code, label: localeNameOf(item.code, language) }))
      .filter(
        (item) =>
          !keyword ||
          item.label.toLowerCase().includes(keyword) ||
          item.code.toLowerCase().includes(keyword)
      );
  }, [filter, props.locales, language]);

  const backdrop = useBackdropDismiss(props.onClose);

  useEffect(() => {
    if (!props.open) {
      setFilter("");
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") props.onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [props.open, props.onClose]);

  if (!props.open) return null;

  return (
    <div className="uc-scrim" {...backdrop}>
      <div className="uc-locale-dialog" role="dialog" aria-modal="true" aria-label={t("uc.localeDialogTitle")}>
        <header className="uc-locale-dialog-head">
          <span className="uc-locale-dialog-icon">文/A</span>
          <div>
            <h4>{t("uc.localeDialogTitle")}</h4>
            <p>{t("uc.localeDialogSubtitle")}</p>
          </div>
          <button type="button" className="uc-icon-button" aria-label={t("common.close")} onClick={props.onClose}>
            <X size={15} />
          </button>
        </header>

        <div className="uc-locale-dialog-body">
          <section className="uc-locale-pane">
            <div className="uc-locale-pane-head">
              <span>{t("uc.localeAdded", { count: props.locales.length })}</span>
              <span className="uc-dim">{t("uc.localeProgressTip")}</span>
            </div>
            <div className="uc-locale-table">
              {props.locales.map((code) => {
                const primary = code === props.primary;
                const undeletable = primary || protectedCodes.has(code);
                const progress = props.progressOf(code);
                const isPending = !primary && (!progress.info || !progress.whatsnew);
                return (
                  <div className="uc-locale-row" key={code}>
                    <span className="uc-locale-name">{localeNameOf(code, language)}</span>
                    <span className="uc-mono uc-dim">{code}</span>
                    <span
                      className={`uc-locale-status${primary ? " is-primary" : ""}${isPending ? " is-pending" : ""}`}
                    >
                      {primary
                        ? t("uc.localePrimary")
                        : isPending
                        ? t("uc.localePending")
                        : t("uc.localeDone")}
                    </span>
                    <span className="uc-locale-progress">
                      <span className={progress.info ? "ok" : ""}>
                        {t("uc.progressInfo")} {progress.info ? "✓" : "◌"}
                      </span>
                      <span className={progress.whatsnew ? "ok" : ""}>
                        {t("uc.progressWhatsnew")} {progress.whatsnew ? "✓" : "◌"}
                      </span>
                      <span
                        className={
                          progress.shots !== "—" &&
                          progress.shots !== "0" &&
                          !progress.shots.startsWith("0/") &&
                          !progress.shots.endsWith("/0")
                            ? "ok"
                            : ""
                        }
                      >
                        {t("uc.progressShots")} {progress.shots}
                      </span>
                    </span>
                    {/* 只读（两端全锁）：删除按钮整体不展示 */}
                    {props.readOnly ? null : (
                      <button
                        type="button"
                        className="uc-icon-button"
                        disabled={undeletable}
                        aria-label={undeletable ? t("uc.localePrimaryNoDelete") : t("uc.localeRemove", { name: localeNameOf(code, language) })}
                        title={undeletable ? t("uc.localePrimaryNoDelete") : t("uc.localeRemove", { name: localeNameOf(code, language) })}
                        onClick={() => props.onRemove(code)}
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* 只读（两端全锁）：添加区整体不展示，只留上半区已添加语言供查看 */}
          {props.readOnly ? null : (
            <section className="uc-locale-pane">
              <div className="uc-locale-pane-head">
                <span>{t("uc.localeAddTitle")}</span>
                <span className="uc-dim">{t("uc.localeAddTip")}</span>
              </div>
              <label className="uc-search">
                <Search size={15} />
                <input
                  type="search"
                  value={filter}
                  placeholder={t("uc.localeSearchPlaceholder")}
                  onChange={(event) => setFilter(event.target.value)}
                />
              </label>
              <div className="uc-locale-pool">
                {pool.map((item) => (
                  <button
                    type="button"
                    key={item.code}
                    className="uc-pool-chip"
                    onClick={() => props.onAdd(item.code)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>

        <footer className="uc-locale-dialog-foot">
          <span className="uc-locale-service">
            <Settings2 size={14} />
            {t("uc.localeService")}
          </span>
          <button type="button" className="uc-primary-button" onClick={props.onClose}>
            {t("uc.localeDoneBtn")}
          </button>
        </footer>
      </div>
    </div>
  );
}
