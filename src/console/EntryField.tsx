import { Lock, Unlock } from "lucide-react";
import type { StoreKind } from "../types";
import { useT, type TranslationKey } from "../i18n";
import { storeHasField, type UnifiedFieldSpec } from "./fields";
import {
  formatCount,
  getEntryValue,
  type BindingMode,
  type EntryTarget,
  type MetadataPair
} from "./unified";

/**
 * Entry 条目组件：一条审核信息，组件内同时容纳两端内容。
 * 双端字段恒展示两行（App Store / Google Play 各一行），右上角一个 lock 按钮：
 *   - 锁定（数据上「两端一致」/ !split）：改任一行镜像写两端（target="sync"）；
 *   - 解锁（分端 / split）：两行各写各端，互不影响；
 *   - 任一端选中版本只读 → 锁不住，lock 按钮禁用、强制按独立呈现。
 * 单端字段恒 1 行、无 lock 按钮。结构差异（应用分类）由 Step1 专门渲染。
 */

const STORE_NAMES: Record<StoreKind, string> = { apple: "App Store", google: "Google Play" };

interface EntryFieldProps {
  spec: UnifiedFieldSpec;
  pair: MetadataPair;
  mode: BindingMode;
  locale: string;
  split: boolean;
  /** 当前语言待翻译 → 空值显示占位文案 */
  pendingLocale?: boolean;
  readOnly?: boolean;
  /** 按端只读（该端选中的版本不可编辑时,条目里该端的行为只读态） */
  readOnlyByStore?: Partial<Record<StoreKind, boolean>>;
  /** 按端覆盖只读悬停说明（如 App Store 首次上架无「更新说明」时区分于「版本已发布锁定」） */
  readOnlyTipByStore?: Partial<Record<StoreKind, string>>;
  /** 按端覆盖空值占位提示 */
  placeholderByStore?: Partial<Record<StoreKind, string>>;
  multiline?: boolean;
  rows?: number;
  onChange: (target: EntryTarget, value: string) => void;
  onToggleSplit?: () => void;
}

function labelKeyOf(spec: UnifiedFieldSpec): TranslationKey {
  return `uc.field.${spec.key}` as TranslationKey;
}

export function EntryField(props: EntryFieldProps) {
  const t = useT();
  const { spec, mode } = props;
  const value = getEntryValue(props.pair, spec, props.locale);
  const singleStore: StoreKind | null =
    mode !== "dual" ? mode : spec.stores.length === 1 ? spec.stores[0] : null;
  const isDualField = spec.stores.length === 2 && mode === "dual";
  /** 某端是否只读：整体只读，或该端选中版本已发布（按端只读）。 */
  const sideReadOnly = (store: StoreKind): boolean =>
    Boolean(props.readOnly) || Boolean(props.readOnlyByStore?.[store]);
  // 两端都可编辑才允许锁定；任一端只读则锁不住（强制按独立编辑呈现）。
  const bothEditable = isDualField && !sideReadOnly("apple") && !sideReadOnly("google");
  // 锁定态 = 数据上「两端一致」（!split）且两端都可编辑；据此决定镜像写入与按钮形态。
  const locked = isDualField && !props.split && bothEditable;
  const placeholder =
    props.pendingLocale && spec.localized ? t("uc.pendingPlaceholder") : undefined;

  /** 某端行的只读原因(悬停气泡):优先使用按端自定义原因，否则按整体锁定 / 版本锁定提示。 */
  const lockTip = (store: StoreKind): string | undefined => {
    if (props.readOnlyTipByStore?.[store]) return props.readOnlyTipByStore[store];
    if (props.readOnly) return t("uc.lockedTipAll");
    return props.readOnlyByStore?.[store]
      ? t("uc.lockedTipStore", { store: STORE_NAMES[store] })
      : undefined;
  };

  /**
   * 渲染一端的输入行内容。store=展示/计数所属端；writeTarget=写入目标：
   * 锁定时传 "sync"（镜像两端），解锁/单端时传 store（仅写该端）。
   */
  const renderInput = (store: StoreKind, writeTarget: EntryTarget, current: string, max?: number) => {
    const readOnly = sideReadOnly(store);
    const inputPlaceholder = props.placeholderByStore?.[store] ?? placeholder;
    const handle = (next: string) => {
      if (!readOnly) props.onChange(writeTarget, next);
    };
    const count = max ? formatCount(current, max) : null;
    return (
      <>
        {props.multiline ? (
          <textarea
            className="uc-bare"
            rows={props.rows ?? 5}
            value={current}
            placeholder={inputPlaceholder}
            readOnly={readOnly}
            onChange={(event) => handle(event.target.value)}
          />
        ) : (
          <input
            className="uc-bare"
            type="text"
            value={current}
            placeholder={inputPlaceholder}
            readOnly={readOnly}
            onChange={(event) => handle(event.target.value)}
          />
        )}
        {count ? (
          <span className={`uc-entry-count uc-mono ${count.over ? "is-over" : ""}`}>{count.text}</span>
        ) : (
          <span className="uc-entry-count" />
        )}
      </>
    );
  };

  const rowClass = `uc-entry-row${props.multiline ? " is-area" : ""}`;

  // lock 开关：落在 App Store 行与 Google Play 行的分隔线中点（两端导轨之间），更醒目。
  // 禁用态保留原生 button（用 aria-disabled 而非 disabled 属性）:Chromium 下 disabled 按钮
  // 不触发 hover、title 气泡不显示;这里要让「为何锁不住」的悬停说明可见,故改用 aria-disabled
  // + tabIndex=-1(移出 Tab 序) + onClick 守卫,等效禁用但保住 title。
  const lockButton =
    isDualField && props.onToggleSplit && !props.readOnly ? (
      <button
        type="button"
        className={`uc-entry-lock uc-entry-lock-mid${locked ? " is-locked" : ""}${
          bothEditable ? "" : " is-disabled"
        }`}
        aria-pressed={locked}
        aria-disabled={!bothEditable}
        tabIndex={bothEditable ? undefined : -1}
        aria-label={
          !bothEditable ? t("uc.lockDisabledTip") : locked ? t("uc.lockOn") : t("uc.lockOff")
        }
        title={
          !bothEditable
            ? t("uc.lockDisabledTip")
            : locked
            ? t("uc.actionSplitTip")
            : t("uc.actionUnsplitTip")
        }
        onClick={() => {
          if (bothEditable) props.onToggleSplit?.();
        }}
      >
        {locked ? <Lock size={15} /> : <Unlock size={15} />}
      </button>
    ) : null;

  return (
    <div className={`uc-entry${isDualField && !locked ? " is-split" : ""}`}>
      <div className="uc-entry-head">
        <span className="uc-entry-label">{t(labelKeyOf(spec))}</span>
        <span className="uc-entry-spacer" />
        {/* 头部右侧只保留平台归属标签(双端/仅 X);字数由各行输入框末尾的 x/max 计数体现 */}
        {isDualField ? (
          <span className="uc-tag uc-tag-both" data-tip={t("uc.tagTipBoth")}>
            {t("uc.tagBoth")}
          </span>
        ) : (
          <span
            className={`uc-tag uc-tag-${singleStore || spec.stores[0]}`}
            data-tip={
              mode === "dual"
                ? t("uc.tagTipOnly", { store: STORE_NAMES[spec.stores[0]] })
                : t("uc.tagTipSingle", { store: STORE_NAMES[singleStore || spec.stores[0]] })
            }
          >
            {mode === "dual"
              ? t("uc.tagOnly", { store: STORE_NAMES[spec.stores[0]] })
              : STORE_NAMES[singleStore || spec.stores[0]]}
          </span>
        )}
      </div>

      {!isDualField || singleStore ? (
        <div className={rowClass} data-tip={lockTip(singleStore || spec.stores[0])}>
          <span className="uc-entry-rail">{STORE_NAMES[singleStore || spec.stores[0]]}</span>
          {renderInput(
            singleStore || spec.stores[0],
            singleStore || spec.stores[0],
            value[singleStore || spec.stores[0]],
            spec.limits?.[singleStore || spec.stores[0]]
          )}
        </div>
      ) : (
        // 双端字段恒展示两行；锁定时各行写 "sync" 镜像两端，解锁时各写各端。
        // lockButton 放在两行之前（绝对定位落在分隔线中点），保证最后一行仍是 :last-child（圆角）。
        <div className="uc-entry-rows">
          {lockButton}
          {(["apple", "google"] as StoreKind[]).filter((store) => storeHasField(spec, store)).map((store) => (
            <div className={rowClass} key={store} data-tip={lockTip(store)}>
              <span className="uc-entry-rail">{STORE_NAMES[store]}</span>
              {renderInput(store, locked ? "sync" : store, value[store], spec.limits?.[store])}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
