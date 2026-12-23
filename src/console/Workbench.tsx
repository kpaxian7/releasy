import { type ReactNode } from "react";
import type { StoreVersion } from "../types";
import { useT, type TranslationKey } from "../i18n";
import { bindingDisplay, type AppBinding } from "./bindings";

/**
 * 统一工作台主区（spec §2）：页头（发布版本 + 双端版本徽标）+ 4 步页签 + 步骤面板。
 * 两端各自独立选版本（侧边栏 ReleaseRail 的 switch 切换列表）;
 * 页头同时显示两端当前选中的版本,主区左黑右米白、无第二层侧栏。
 */

export type UnifiedStep = 1 | 2 | 3 | 4;

interface WorkbenchProps {
  binding: AppBinding;
  appleVersion?: StoreVersion;
  googleVersion?: StoreVersion;
  /** 新建中的版本号:创建并载入完成前页头先显示它(此时选中的仍是旧版本或尚未进列表) */
  pendingVersion?: string;
  step: UnifiedStep;
  stepStates: Record<UnifiedStep, string>;
  onStepChange: (step: UnifiedStep) => void;
  children: ReactNode;
  /** 翻译全部进行中的遮罩(覆盖编辑面,阻止途中误改) */
  overlay?: ReactNode;
  /** 绑定首次信息拉取完成前隐藏步骤页签行（后续切步骤再拉信息不隐藏） */
  hideStepTabs?: boolean;
}

const STEP_DEFS: { step: UnifiedStep; labelKey: TranslationKey }[] = [
  { step: 1, labelKey: "uc.step1" },
  { step: 2, labelKey: "uc.step2" },
  { step: 3, labelKey: "uc.step3" },
  { step: 4, labelKey: "uc.step4" }
];

function normVersion(value?: string): string {
  return String(value || "").trim().replace(/^v/i, "");
}

export function Workbench(props: WorkbenchProps) {
  const t = useT();
  const display = bindingDisplay(props.binding);
  const rawTitleVersion = props.pendingVersion
    ? normVersion(props.pendingVersion)
    : props.appleVersion
    ? normVersion(props.appleVersion.versionString)
    : props.googleVersion
    ? normVersion(props.googleVersion.versionString)
    : "";
  const titleVersion = rawTitleVersion ? `v${rawTitleVersion}` : "";

  return (
    <div className="uc-workbench">
      <main className="uc-main">
        <header className="uc-main-head">
          <div>
            <span className="uc-eyebrow">{display.name || t("common.unnamedApp")}</span>
            {titleVersion ? (
              <h2 className="uc-release-title" aria-label={t("uc.releaseTitle", { version: titleVersion })}>
                <span className="uc-release-word" aria-hidden="true">{t("uc.releaseWord")}</span>
                <span className="uc-release-ver" aria-hidden="true">{titleVersion.slice(1)}</span>
              </h2>
            ) : (
              <h2>{t("uc.noReleaseSelected")}</h2>
            )}
          </div>
          {/* 右上角预留区：版本/锁定徽标按产品决定不再展示（含另一分支的分段胶囊），内容待定 */}
          <div className="uc-main-meta" />
        </header>

        {props.hideStepTabs ? null : (
        <nav className="uc-step-tabs" aria-label={t("uc.stepsAria")}>
          {STEP_DEFS.map((item) => (
            <button
              type="button"
              key={item.step}
              className={`uc-step-tab ${props.step === item.step ? "is-active" : ""}`}
              onClick={() => props.onStepChange(item.step)}
            >
              <span className="uc-step-num uc-mono">{`0${item.step}`}</span>
              <span className="uc-step-name">{t(item.labelKey)}</span>
              <span className="uc-step-state">{props.stepStates[item.step]}</span>
            </button>
          ))}
        </nav>
        )}

        <div className="uc-panel-zone">
          {props.children}
          {props.overlay}
        </div>
      </main>
    </div>
  );
}
