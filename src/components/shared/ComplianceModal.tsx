import { useEffect, useRef, useState } from "react";
import { AlertTriangle, ExternalLink, RefreshCw } from "lucide-react";
import type { AppleBuildOption, AppleEncryptionDeclaration } from "../../types";
import { useT } from "../../i18n";
import { useBackdropDismiss } from "./useBackdropDismiss";

/** 出口合规：build + 加密算法（豁免/标准/专有/混合）+（非豁免时）加密声明 id。 */
export interface ComplianceUpdate {
  buildId: string;
  encryptionAlgorithm: "exempt" | "standard" | "proprietary" | "mixed";
  appEncryptionDeclarationId?: string;
}

export const APPLE_LEARN_MORE_URL =
  "https://developer.apple.com/documentation/security/complying_with_encryption_export_regulations";

/** 该 build 的出口合规是否未设置（本地已设过 或 远端 usesNonExemptEncryption 非空 即视为已配置）。 */
export function isComplianceMissing(build: AppleBuildOption) {
  if (build.localComplianceSet) return false;
  return build.usesNonExemptEncryption == null;
}

interface ComplianceModalProps {
  build: AppleBuildOption;
  initial: {
    encryptionAlgorithm: ComplianceUpdate["encryptionAlgorithm"];
    appEncryptionDeclarationId: string;
  };
  saving: boolean;
  errorReason?: string;
  declarations: AppleEncryptionDeclaration[];
  declarationsLoading: boolean;
  declarationsError?: string;
  appleAppId?: string;
  onFetchDeclarations: () => Promise<void> | void;
  onClose: () => void;
  onSave: (payload: ComplianceUpdate) => Promise<void>;
}

export function ComplianceModal(props: ComplianceModalProps) {
  const t = useT();
  const [algorithm, setAlgorithm] = useState<ComplianceUpdate["encryptionAlgorithm"]>(
    props.initial.encryptionAlgorithm
  );
  const [declarationId, setDeclarationId] = useState(props.initial.appEncryptionDeclarationId);
  const requiresDeclaration = algorithm !== "exempt";
  const hasDeclarations = props.declarations.length > 0;
  const declarationOptionExists = props.declarations.some((item) => item.id === declarationId);
  const canSave =
    !props.saving &&
    (!requiresDeclaration ||
      (hasDeclarations && declarationId.trim().length > 0 && declarationOptionExists));

  const fetchDeclarationsRef = useRef(props.onFetchDeclarations);
  useEffect(() => {
    fetchDeclarationsRef.current = props.onFetchDeclarations;
  }, [props.onFetchDeclarations]);
  const fetchedOnceRef = useRef(false);
  useEffect(() => {
    if (!requiresDeclaration) return;
    if (fetchedOnceRef.current) return;
    fetchedOnceRef.current = true;
    void fetchDeclarationsRef.current();
  }, [requiresDeclaration]);

  useEffect(() => {
    if (!requiresDeclaration) return;
    if (props.declarationsLoading || props.declarations.length === 0) return;
    if (declarationId && declarationOptionExists) return;
    setDeclarationId(props.declarations[0].id);
  }, [declarationId, declarationOptionExists, props.declarations, props.declarationsLoading, requiresDeclaration]);

  const onCloseRef = useRef(props.onClose);
  useEffect(() => {
    onCloseRef.current = props.onClose;
  }, [props.onClose]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !props.saving) onCloseRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [props.saving]);

  const backdrop = useBackdropDismiss(() => {
    if (!props.saving) props.onClose();
  });
  const ascCreateUrl = props.appleAppId
    ? `https://appstoreconnect.apple.com/apps/${props.appleAppId}/distribution/encryption`
    : "https://appstoreconnect.apple.com/";

  return (
    <div className="modal-overlay" role="dialog" aria-modal="true" {...backdrop}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <header className="modal-head">
          <strong>{t("deploy.exportComplianceModalTitle")}</strong>
          <span>
            {t("deploy.exportComplianceModalSubtitle", {
              build: props.build.buildVersion || props.build.id
            })}
          </span>
        </header>
        <div className="modal-body">
          <p className="modal-question">{t("deploy.encryptionQuestion")}</p>
          <div className="encryption-options">
            {(
              [
                { value: "standard", label: t("deploy.encryptionStandard") },
                { value: "proprietary", label: t("deploy.encryptionProprietary") },
                { value: "mixed", label: t("deploy.encryptionMixed") },
                { value: "exempt", label: t("deploy.encryptionExempt") }
              ] as { value: ComplianceUpdate["encryptionAlgorithm"]; label: string }[]
            ).map((option) => (
              <label className="radio-card" key={option.value}>
                <input
                  type="radio"
                  name="compliance-algorithm"
                  checked={algorithm === option.value}
                  onChange={() => setAlgorithm(option.value)}
                />
                <span>{option.label}</span>
              </label>
            ))}
          </div>
          {requiresDeclaration && (
            <div className="modal-field">
              <div className="modal-field-head">
                <span>{t("deploy.encryptionDeclarationId")}</span>
                {hasDeclarations && !props.declarationsLoading && !props.declarationsError ? (
                  <button
                    type="button"
                    className="modal-inline-refresh"
                    disabled={props.saving}
                    onClick={() => void fetchDeclarationsRef.current()}
                  >
                    <RefreshCw size={12} />
                    <span>{t("deploy.encryptionDeclarationRefresh")}</span>
                  </button>
                ) : null}
              </div>
              {props.declarationsLoading ? (
                <div className="modal-hint is-loading">
                  <RefreshCw size={13} className="spin" />
                  <span>{t("deploy.encryptionDeclarationLoading")}</span>
                </div>
              ) : props.declarationsError ? (
                <div className="modal-error">
                  <span>{t("deploy.encryptionDeclarationListFailed", { reason: props.declarationsError })}</span>
                  <button
                    type="button"
                    className="uc-link-button"
                    onClick={() => void fetchDeclarationsRef.current()}
                  >
                    {t("uc.retry")}
                  </button>
                </div>
              ) : !hasDeclarations ? (
                <div className="modal-hint">
                  <span>{t("deploy.encryptionDeclarationEmpty")}</span>
                  <div className="modal-hint-actions">
                    <a className="modal-hint-link" href={ascCreateUrl} target="_blank" rel="noreferrer">
                      <span>{t("deploy.encryptionDeclarationCreate")}</span>
                      <ExternalLink size={12} />
                    </a>
                    <button
                      type="button"
                      className="modal-hint-refresh"
                      disabled={props.saving}
                      onClick={() => void fetchDeclarationsRef.current()}
                    >
                      <RefreshCw size={12} />
                      <span>{t("deploy.encryptionDeclarationRefresh")}</span>
                    </button>
                  </div>
                </div>
              ) : (
                <select value={declarationId} onChange={(e) => setDeclarationId(e.target.value)}>
                  {!declarationOptionExists && (
                    <option value="" disabled>
                      {t("deploy.encryptionDeclarationPickPlaceholder")}
                    </option>
                  )}
                  {props.declarations.map((item) => (
                    <option key={item.id} value={item.id}>
                      {t("deploy.encryptionDeclarationOption", {
                        name: item.documentName || item.codeValue || item.id,
                        state: item.state || ""
                      })}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}
          <div className="modal-callout">
            <AlertTriangle size={14} />
            <div>
              <span>{t("deploy.exportComplianceCallout")}</span>
              <a href={APPLE_LEARN_MORE_URL} target="_blank" rel="noreferrer">
                {t("deploy.exportComplianceLearnMore")}
                <ExternalLink size={12} />
              </a>
            </div>
          </div>
          {props.errorReason && <div className="modal-error">{props.errorReason}</div>}
        </div>
        <footer className="modal-actions">
          <button className="secondary" onClick={props.onClose} disabled={props.saving}>
            {t("deploy.exportComplianceCancel")}
          </button>
          <button
            className="primary"
            disabled={!canSave}
            onClick={() =>
              props.onSave({
                buildId: props.build.id,
                encryptionAlgorithm: algorithm,
                appEncryptionDeclarationId: requiresDeclaration ? declarationId.trim() : ""
              })
            }
          >
            {props.saving ? t("deploy.exportComplianceSaving") : t("deploy.exportComplianceSave")}
          </button>
        </footer>
      </div>
    </div>
  );
}
