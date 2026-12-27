import { ArrowLeft, ArrowLeftRight, Settings } from "lucide-react";
import type { ReactNode } from "react";
import type { WorkspaceKind } from "../../types";
import { useT } from "../../i18n";
import brandLogo from "../../assets/brand-logo.png";

interface SidebarProps {
  workspace: WorkspaceKind;
  hasActiveBinding: boolean;
  /** 未进入绑定但当前在设置页/引导页时，展示回到「选择应用」的入口 */
  showChooseApp?: boolean;
  /** 当前绑定应用的版本与状态导航轨 */
  unifiedRail?: ReactNode;
  onSwitchApp: () => void;
  onChooseWorkspace: (next: WorkspaceKind) => void;
}

export function Sidebar({
  workspace,
  hasActiveBinding,
  showChooseApp = false,
  unifiedRail,
  onSwitchApp,
  onChooseWorkspace
}: SidebarProps) {
  const t = useT();
  const showSwitchEntry = hasActiveBinding || showChooseApp;
  const switchLabel = hasActiveBinding ? t("sidebar.switchApp") : t("sidebar.chooseApp");

  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="brand-mark">
          <img src={brandLogo} alt="" />
        </div>
        <strong className="brand-wordmark">Releasy</strong>
      </div>

      {showSwitchEntry || unifiedRail ? (
        <nav className="store-nav" aria-label="store navigation">
          {showSwitchEntry ? (
            <button
              type="button"
              className="nav-button switch-app-entry"
              onClick={onSwitchApp}
              title={switchLabel}
            >
              {hasActiveBinding ? (
                <ArrowLeftRight size={15} strokeWidth={1.85} />
              ) : (
                <ArrowLeft size={15} strokeWidth={1.85} />
              )}
              <span>{switchLabel}</span>
            </button>
          ) : null}
          {unifiedRail}
        </nav>
      ) : null}

      <div className="sidebar-bottom">
        <button
          type="button"
          className={`nav-button settings-entry ${workspace === "settings" ? "active" : ""}`}
          onClick={() => onChooseWorkspace("settings")}
        >
          <Settings size={16} strokeWidth={1.75} />
          <span>{t("sidebar.settingsEntry")}</span>
        </button>
      </div>
    </aside>
  );
}
