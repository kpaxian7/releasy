import { ArrowLeft, Settings } from "lucide-react";
import type { WorkspaceKind } from "../../types";
import { useT } from "../../i18n";

interface HomeTopBarProps {
  workspace: WorkspaceKind;
  onGoHome: () => void;
  onOpenSettings: () => void;
}

/**
 * 首页（未进入具体应用工作台前）的无侧栏极简外壳：
 * - 顶部仅保留无边框窗口拖拽热区（给 macOS 红黄绿窗口控制按钮留出纯净画布）；
 * - 左下角悬浮「账号与设置」按钮；在设置页内同时提供顶部「返回选择应用」按钮。
 */
export function HomeTopBar({ workspace, onGoHome, onOpenSettings }: HomeTopBarProps) {
  const t = useT();
  const inSettings = workspace === "settings";

  return (
    <>
      <div className="home-dragstrip" aria-hidden="true" />

      {inSettings ? (
        <div className="home-settings-backbar">
          <button type="button" className="uc-ghost-button" onClick={onGoHome}>
            <ArrowLeft size={14} strokeWidth={1.85} />
            <span>{t("sidebar.chooseApp")}</span>
          </button>
        </div>
      ) : null}

      <button
        type="button"
        className={`home-floating-settings settings-entry${inSettings ? " is-active" : ""}`}
        onClick={inSettings ? onGoHome : onOpenSettings}
      >
        <Settings size={16} strokeWidth={1.75} />
        <span>{t("sidebar.settingsEntry")}</span>
      </button>
    </>
  );
}
