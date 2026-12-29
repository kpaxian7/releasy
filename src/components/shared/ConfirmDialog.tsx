import { useEffect } from "react";
import type { ConfirmDialogRequest } from "../../app/useStatusBridge";
import { useBackdropDismiss } from "./useBackdropDismiss";

interface ConfirmDialogProps {
  request: ConfirmDialogRequest | null;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({ request, onConfirm, onCancel }: ConfirmDialogProps) {
  const backdrop = useBackdropDismiss(onCancel);

  useEffect(() => {
    if (!request) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [request, onCancel]);

  if (!request) return null;

  return (
    <div className="uc-scrim" {...backdrop}>
      <div
        className="uc-bind-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="releasy-confirm-title"
        aria-describedby="releasy-confirm-desc"
        data-testid="confirm-dialog"
      >
        <h2 id="releasy-confirm-title">{request.title}</h2>
        <p id="releasy-confirm-desc" className="uc-bind-dialog-dim">
          {request.message}
        </p>
        <div className="uc-bind-dialog-actions">
          <button
            type="button"
            className="uc-ghost-button"
            data-action="cancel"
            autoFocus
            onClick={onCancel}
          >
            {request.cancelLabel}
          </button>
          <button
            type="button"
            className={request.danger ? "uc-bind-danger" : "uc-primary-button"}
            data-action="confirm"
            onClick={onConfirm}
          >
            {request.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
