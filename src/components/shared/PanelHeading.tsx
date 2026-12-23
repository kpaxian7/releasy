import { RefreshCw, type Settings } from "lucide-react";

interface PanelHeadingProps {
  icon: typeof Settings;
  title: string;
  actionLabel?: string;
  actionIcon?: typeof Settings;
  actionLoading?: boolean;
  actionDisabled?: boolean;
  onAction?: () => Promise<void> | void;
}

export function PanelHeading({
  icon: Icon,
  title,
  actionLabel,
  actionIcon: ActionIcon,
  actionLoading,
  actionDisabled,
  onAction
}: PanelHeadingProps) {
  return (
    <header className="panel-heading">
      <h2>
        <Icon size={16} />
        {title}
      </h2>
      {actionLabel ? (
        <button className="secondary compact" onClick={onAction} disabled={actionDisabled || actionLoading}>
          {actionLoading ? <RefreshCw size={15} className="spin" /> : ActionIcon ? <ActionIcon size={15} /> : null}
          {actionLabel}
        </button>
      ) : null}
    </header>
  );
}
