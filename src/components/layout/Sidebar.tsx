import { Rocket, Settings } from "lucide-react";
import type { ReactNode } from "react";
import type { WorkspaceKind } from "../../types";
import { useT } from "../../i18n";
import brandLogo from "../../assets/brand-logo.png";

interface SidebarProps {
  workspace: WorkspaceKind;
  /** 底部消息入口(由 App 注入 ActivityCenter) */
  activity?: ReactNode;
  /** 「发布工作台」入口下方的发布导航（进入绑定后由 App 注入 ReleaseRail） */
  unifiedRail?: ReactNode;
  onChooseWorkspace: (next: WorkspaceKind) => void;
}

export function Sidebar({ workspace, activity, unifiedRail, onChooseWorkspace }: SidebarProps) {
  const t = useT();

  return (
    <aside className="sidebar">
      <div className="brand">
        <div className="brand-mark">
          <img src={brandLogo} alt="" />
        </div>
        <div>
          <strong>Releasy</strong>
          <span>{t("sidebar.brandSubtitle")}</span>
        </div>
      </div>

      <nav className="store-nav" aria-label="store navigation">
        <button
          className={`nav-button ${workspace === "unified" ? "active" : ""}`}
          onClick={() => onChooseWorkspace("unified")}
          title={t("sidebar.unifiedEntry")}
        >
          <Rocket size={16} strokeWidth={1.75} />
          <span>{t("sidebar.unifiedEntry")}</span>
        </button>
        {unifiedRail}
      </nav>

      <div className="sidebar-bottom">
        {activity ? <div className="sidebar-footer">{activity}</div> : null}
        <button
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
