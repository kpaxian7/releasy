import { useEffect, useRef, useState } from "react";
import { ChevronDown, Languages } from "lucide-react";
import { useI18n, type TranslationKey } from "../i18n";
import type { LocaleStatus } from "./bindings";
import { localeNameOf } from "./LocaleDialog";

/**
 * 本地化栏：语言 chips（主语言「主」/ 待翻译 ◌ / 已翻译无角标）+ 翻译全部 + 管理语言。
 * 主语言恒定最左；最多 5 个按钮，超出则第 5 个为聚合按钮（hover 弹出其余语言）。
 * 点击 chip 全局切换当前编辑语言。
 */

interface LocaleBarProps {
  locales: string[];
  status: Record<string, LocaleStatus>;
  active: string;
  translating: boolean;
  /** 主语言源文自上次翻译后改动 → 在「翻译全部」上亮红点提示重新翻译 */
  stale?: boolean;
  /** 副标语（步骤 3 为「翻译只换文字 · 版式不变」） */
  miniLabelKey?: TranslationKey;
  /**
   * 内嵌形态：渲染在「涉及多语言的卡片」标题右侧（无外框/无「本地化」标语,控件紧凑），
   * 让语言配置与它作用的 block 直接关联（不随语言变化的卡片不带它）。
   */
  embedded?: boolean;
  /** 只读（两端选中版本都不可编辑）：隐藏「翻译全部」与「管理语言」，仅保留语言 chips 切换查看。 */
  readOnly?: boolean;
  onSelect: (code: string) => void;
  onTranslateAll: () => void;
  onManage: () => void;
}

export function LocaleBar(props: LocaleBarProps) {
  const { t, language } = useI18n();
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  // 仅主语言带「主」角标;待翻译以虚线边框(is-pending)表达,不再加 ◌ 圆点;已翻译无角标
  const localeStateMark = (status?: LocaleStatus): string => {
    if (status === "source") return t("uc.localePrimaryMark");
    return "";
  };

  const renderChip = (code: string) => {
    const status = props.status[code];
    const mark = localeStateMark(status);
    return (
      <button
        type="button"
        key={code}
        className={`uc-lang-chip${code === props.active ? " is-active" : ""}${
          status === "pending" ? " is-pending" : ""
        }`}
        title={status === "pending" ? t("uc.localeChipPendingTip") : undefined}
        onClick={() => props.onSelect(code)}
      >
        <span>{localeNameOf(code, language)}</span>
        {mark ? <span className="uc-lang-chip-state">{mark}</span> : null}
      </button>
    );
  };

  // 主语言恒定最左;最多 5 个按钮,超出则前 4 个为语言 + 第 5 个聚合按钮(hover 弹出其余)
  const primary = props.locales.find((code) => props.status[code] === "source") ?? props.locales[0];
  const ordered = primary
    ? [primary, ...props.locales.filter((code) => code !== primary)]
    : props.locales;
  const MAX_CHIPS = 5;
  const overflow = ordered.length > MAX_CHIPS ? ordered.slice(MAX_CHIPS - 1) : [];
  const visible = overflow.length > 0 ? ordered.slice(0, MAX_CHIPS - 1) : ordered;
  const activeInOverflow = overflow.includes(props.active);

  useEffect(() => {
    if (overflow.length === 0 && moreOpen) setMoreOpen(false);
  }, [overflow.length, moreOpen]);

  useEffect(() => {
    if (!moreOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (moreRef.current && !moreRef.current.contains(event.target as Node)) {
        setMoreOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMoreOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [moreOpen]);

  const chips = (
    <div className="uc-lang-chips">
      {visible.map(renderChip)}
      {overflow.length > 0 ? (
        <div ref={moreRef} className={`uc-lang-more${moreOpen ? " is-open" : ""}`}>
          <button
            type="button"
            className={`uc-lang-chip uc-lang-more-trigger${activeInOverflow ? " is-active" : ""}`}
            aria-haspopup="menu"
            aria-expanded={moreOpen}
            title={t("uc.moreLocales")}
            onClick={() => setMoreOpen((open) => !open)}
          >
            <span className={activeInOverflow ? undefined : "uc-mono"}>
              {activeInOverflow ? localeNameOf(props.active, language) : `+${overflow.length}`}
            </span>
            <ChevronDown size={12} aria-hidden="true" />
          </button>
          <div className="uc-lang-more-pop" role="menu">
            {overflow.map((code) => {
              const status = props.status[code];
              const mark = localeStateMark(status);
              return (
                <button
                  type="button"
                  key={code}
                  role="menuitem"
                  className={`uc-lang-more-item${code === props.active ? " is-active" : ""}${
                    status === "pending" ? " is-pending" : ""
                  }`}
                  title={status === "pending" ? t("uc.localeChipPendingTip") : undefined}
                  onClick={() => {
                    setMoreOpen(false);
                    props.onSelect(code);
                  }}
                >
                  <span>{localeNameOf(code, language)}</span>
                  {mark ? <span className="uc-lang-chip-state">{mark}</span> : null}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );

  // 只读（两端全锁）：「翻译全部」与「管理语言」整体隐藏——语言 chips 仍可切换查看各语言内容
  const actions = props.readOnly ? null : (
    <div className="uc-locale-actions">
      <button
        type="button"
        className="uc-ghost-button"
        disabled={props.translating}
        onClick={props.onTranslateAll}
        title={props.stale && !props.translating ? t("uc.translateStaleTip") : undefined}
      >
        <Languages size={14} />
        <span className="uc-translate-label">
          {props.translating ? t("uc.translating") : t("uc.translateAll")}
          {props.stale && !props.translating ? <span className="uc-translate-dot" aria-hidden="true" /> : null}
        </span>
      </button>
      <button type="button" className="uc-ghost-button" onClick={props.onManage}>
        {t("uc.manageLocales")}
      </button>
    </div>
  );

  if (props.embedded) {
    return (
      <div className="uc-locale-inline">
        {chips}
        {actions}
      </div>
    );
  }

  return (
    <div className="uc-locale-bar">
      <div className="uc-locale-cap">
        <span className="uc-locale-cap-label">{t("uc.localeBarTitle")}</span>
        <span className="uc-locale-cap-mini">{t(props.miniLabelKey || "uc.localeBarShared")}</span>
      </div>
      {chips}
      {actions}
    </div>
  );
}
