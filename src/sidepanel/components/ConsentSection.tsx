import { useState } from "react";
import { Check, Copy, Shield, ShieldAlert, ShieldCheck } from "lucide-react";
import type { ConsentInfo, ConsentSignalStatus } from "../../core/types";
import { truncateMiddle } from "../../core/url";
import { formatConsentOverallLabel } from "../lib/signals";
import { CopyButton, copyText } from "./CopyButton";

function statusLabel(status: ConsentSignalStatus): string {
  switch (status) {
    case "granted":
      return "Granted";
    case "denied":
      return "Denied";
    case "not_set":
      return "Not set";
  }
}

export function ConsentSection({ consent }: { consent: ConsentInfo }) {
  const [copied, setCopied] = useState(false);
  const raw = consent.raw;

  const hasRawMeta = Boolean(
    raw &&
      (raw.gcs ||
        raw.gcd ||
        raw.dma !== undefined ||
        raw.dmaCps ||
        raw.npa ||
        raw.asc ||
        raw.gdpr !== undefined ||
        raw.gdprConsent ||
        raw.usPrivacy ||
        raw.gpp ||
        raw.ldu)
  );

  const Icon =
    consent.overall === "granted"
      ? ShieldCheck
      : consent.overall === "denied"
        ? ShieldAlert
        : Shield;

  return (
    <section className={`detail-section consent-card overall-${consent.overall}`}>
      <div className="consent-header">
        <div className="consent-header-left">
          <Icon size={13} className={`consent-header-icon ${consent.overall}`} />
          <h3 className="consent-header-title">Consent Mode</h3>
          <span className={`signal-chip consent-${consent.overall}`}>
            {formatConsentOverallLabel(consent)}
          </span>
          <span className="consent-protocol">{consent.protocol}</span>
        </div>
        <button
          type="button"
          className={`ecom-action-btn ${copied ? "copied" : ""}`}
          title="Copy consent signals as JSON"
          aria-label="Copy consent signals as JSON"
          onClick={() => {
            copyText(JSON.stringify(consent, null, 2));
            setCopied(true);
            setTimeout(() => setCopied(false), 1200);
          }}
        >
          {copied ? <Check size={11} /> : <Copy size={11} />}
          <span>{copied ? "Copied" : "JSON"}</span>
        </button>
      </div>

      {consent.cookielessPing && (
        <div className="consent-callout">
          <strong>Advanced Consent Mode</strong> — cookieless modeling ping sent
          while storage consent is denied.
        </div>
      )}

      {consent.signals.length > 0 && (
        <div className="consent-signals">
          {consent.signals.map((sig) => (
            <div key={sig.key} className="consent-signal-row">
              <div className="consent-signal-main">
                <span className="consent-signal-label">{sig.label}</span>
                <span className="consent-signal-key value-mono">{sig.key}</span>
              </div>
              <div className="consent-signal-right">
                {sig.detail && (
                  <span className="consent-signal-detail">{sig.detail}</span>
                )}
                <span className={`consent-state-pill ${sig.status}`}>
                  {statusLabel(sig.status)}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      {hasRawMeta && raw && (
        <div className="consent-meta-grid">
          {raw.gcs && (
            <div className="ecom-meta-item">
              <span className="ecom-meta-key">GCS</span>
              <span className="ecom-meta-val value-mono">{raw.gcs}</span>
            </div>
          )}
          {raw.gcd && (
            <div className="ecom-meta-item">
              <span className="ecom-meta-key">GCD</span>
              <span className="ecom-meta-val value-mono">{raw.gcd}</span>
            </div>
          )}
          {raw.dma !== undefined && (
            <div className="ecom-meta-item">
              <span className="ecom-meta-key">DMA</span>
              <span className="ecom-meta-val value-mono">
                {raw.dma ? "Enforced (1)" : "Off (0)"}
                {raw.dmaCps ? ` · cps=${raw.dmaCps}` : ""}
              </span>
            </div>
          )}
          {raw.dma === undefined && raw.dmaCps && (
            <div className="ecom-meta-item">
              <span className="ecom-meta-key">DMA CPS</span>
              <span className="ecom-meta-val value-mono">{raw.dmaCps}</span>
            </div>
          )}
          {raw.npa && (
            <div className="ecom-meta-item">
              <span className="ecom-meta-key">NPA</span>
              <span className="ecom-meta-val value-mono">1 (Non-personalized)</span>
            </div>
          )}
          {raw.asc && (
            <div className="ecom-meta-item">
              <span className="ecom-meta-key">UET ASC</span>
              <span className="ecom-meta-val value-mono">{raw.asc}</span>
            </div>
          )}
          {raw.gdpr !== undefined && (
            <div className="ecom-meta-item">
              <span className="ecom-meta-key">GDPR</span>
              <span className="ecom-meta-val value-mono">
                {raw.gdpr ? "Applies (1)" : "No (0)"}
              </span>
            </div>
          )}
          {raw.usPrivacy && (
            <div className="ecom-meta-item">
              <span className="ecom-meta-key">US Privacy</span>
              <span className="ecom-meta-val value-mono">{raw.usPrivacy}</span>
            </div>
          )}
          {raw.ldu && (
            <div className="ecom-meta-item">
              <span className="ecom-meta-key">Meta LDU</span>
              <span className="ecom-meta-val value-mono">Active</span>
            </div>
          )}
          {raw.gpp && (
            <div className="ecom-meta-item ecom-meta-tx">
              <span className="ecom-meta-key">
                GPP{raw.gppSid ? ` (sid=${raw.gppSid})` : ""}
              </span>
              <span className="ecom-meta-val">
                <span className="value-mono">{truncateMiddle(raw.gpp, 34)}</span>
                <CopyButton
                  getText={() => raw.gpp!}
                  label="Copy GPP consent string"
                  className="ecom-tx-copy"
                />
              </span>
            </div>
          )}
          {raw.gdprConsent && (
            <div className="ecom-meta-item ecom-meta-tx">
              <span className="ecom-meta-key">TCF v2</span>
              <span className="ecom-meta-val">
                <span className="value-mono">
                  {truncateMiddle(raw.gdprConsent, 34)}
                </span>
                <CopyButton
                  getText={() => raw.gdprConsent!}
                  label="Copy TCF v2 consent string"
                  className="ecom-tx-copy"
                />
              </span>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
