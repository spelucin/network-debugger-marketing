import { useState } from "react";
import {
  ArrowLeft,
  Blocks,
  ChevronDown,
  ChevronUp,
  FileSearch,
  Link2,
  Server,
  Waypoints,
} from "lucide-react";
import type {
  ConsentInfo,
  GatewayInfo,
  GtmOriginInfo,
  MarketingRequest,
  Platform,
  ServerSideInfo,
} from "../../core/types";
import { PLATFORM_INFO } from "../../core/types";
import { compactUrl, formatTime } from "../../core/url";
import { PlatformIcon, platformDotColor } from "./PlatformIcon";
import { ParamSection } from "./ParamSection";
import { EcommerceSection } from "./EcommerceSection";
import { ConsentSection } from "./ConsentSection";
import { RawSection } from "./RawSection";
import { CopyButton } from "./CopyButton";
import { ExportMenu } from "./ExportMenu";
import { Segmented } from "./Segmented";
import {
  filterRedundantEcommerceParams,
  hasEcommerceContent,
  isPurchaseRequest,
} from "../lib/ecommerce";
import {
  formatConsentBadgeLabel,
  formatConsentTitle,
  formatGtmMethodLabel,
  formatGtmTitle,
  formatServerSideEndpoint,
  formatServerSideTitle,
  getConsentInfo,
  getDeduplicationEventId,
  getGatewayInfo,
  getGtmInfo,
  getServerSideInfo,
} from "../lib/signals";

interface Props {
  request: MarketingRequest;
  onBack: () => void;
  hasPrev?: boolean;
  hasNext?: boolean;
  onNavigate?: (delta: -1 | 1) => void;
  onExportFeedback?: (message: string) => void;
}

export function Detail({
  request,
  onBack,
  hasPrev = false,
  hasNext = false,
  onNavigate,
  onExportFeedback,
}: Props) {
  const [mode, setMode] = useState<"decoded" | "raw">("decoded");
  const decoded = request.decoded;
  const gateway = getGatewayInfo(request);
  const serverSide = getServerSideInfo(request);
  const gtm = getGtmInfo(request);
  const consent = getConsentInfo(request);
  const isPurchase = isPurchaseRequest(request);
  const dedupEventId = getDeduplicationEventId(request);
  const info = PLATFORM_INFO[request.platform];

  return (
    <div className="detail">
      <div className="detail-header">
        <button
          type="button"
          className="icon-btn"
          onClick={onBack}
          title="Back to list"
          aria-label="Back to list"
        >
          <ArrowLeft size={15} />
        </button>
        <span className="detail-brand">
          <PlatformIcon platform={request.platform} size={18} />
        </span>
        <div className="detail-heading">
          <div className="detail-title">
            <span className="detail-title-text">
              {decoded?.eventName ?? "Unknown request"}
            </span>
            {isPurchase && (
              <span className="signal-chip purchase">Purchase</span>
            )}
            {gtm && (
              <span className="signal-chip gtm" title={formatGtmTitle(gtm)}>
                GTM
              </span>
            )}
            {consent && (
              <span
                className={`signal-chip consent-${consent.overall}`}
                title={formatConsentTitle(consent)}
              >
                {formatConsentBadgeLabel(consent)}
              </span>
            )}
            {serverSide && (
              <span
                className="signal-chip server"
                title={formatServerSideTitle(serverSide)}
              >
                {serverSide.badge}
              </span>
            )}
            {gateway && (
              <span className="signal-chip gtg" title="Google Tag Gateway">
                GTG
              </span>
            )}
          </div>
          <div className="detail-sub">
            {info.label}
            {" · "}
            <span className="num">{request.method}</span>
            {" · "}
            <span className="num">{formatTime(request.timestamp)}</span>
          </div>
        </div>
        {onNavigate && (hasPrev || hasNext) && (
          <div className="detail-nav">
            <button
              type="button"
              className="icon-btn"
              disabled={!hasPrev}
              onClick={() => onNavigate(-1)}
              title="Previous request"
              aria-label="Previous request"
            >
              <ChevronUp size={15} />
            </button>
            <button
              type="button"
              className="icon-btn"
              disabled={!hasNext}
              onClick={() => onNavigate(1)}
              title="Next request"
              aria-label="Next request"
            >
              <ChevronDown size={15} />
            </button>
          </div>
        )}
      </div>

      <div className="detail-toolbar">
        <Segmented
          ariaLabel="View mode"
          value={mode}
          options={[
            { id: "decoded", label: "Decoded" },
            { id: "raw", label: "Raw" },
          ]}
          onChange={setMode}
        />
        <ExportMenu
          requests={[request]}
          scope="single"
          variant="toolbar"
          onFeedback={onExportFeedback}
        />
      </div>

      <div className="detail-body">
        {mode === "raw" || !decoded ? (
          <>
            {(serverSide || gateway || gtm || consent) && (
              <div className="detail-raw-routing">
                <DetailMetaCard
                  platform={request.platform}
                  serverSide={serverSide}
                  gateway={gateway}
                  gtm={gtm}
                />
                {consent && <ConsentSection consent={consent} />}
              </div>
            )}
            <RawSection request={request} />
          </>
        ) : (
          <DetailDecoded
            request={request}
            isPurchase={isPurchase}
            serverSide={serverSide}
            gateway={gateway}
            gtm={gtm}
            consent={consent}
            dedupEventId={dedupEventId}
          />
        )}
      </div>
    </div>
  );
}

function DetailMetaCard({
  platform,
  entityLabel,
  entityId,
  serverSide,
  gateway,
  gtm,
  dedupEventId,
}: {
  platform: Platform;
  entityLabel?: string;
  entityId?: string;
  serverSide?: ServerSideInfo;
  gateway?: GatewayInfo;
  gtm?: GtmOriginInfo;
  dedupEventId?: string;
}) {
  if (!entityId && !serverSide && !gateway && !gtm && !dedupEventId) return null;

  return (
    <div className="detail-meta-card">
      {entityId && entityLabel && (
        <div className="meta-card-row">
          <span
            className="entity-dot"
            style={{ background: platformDotColor(platform) }}
          />
          <div className="meta-card-body">
            <div className="meta-card-label">{entityLabel}</div>
            <div className="meta-card-val-row">
              <span className="entity-id value-mono">{entityId}</span>
              <CopyButton
                getText={() => entityId}
                label={`Copy ${entityLabel}`}
                className="meta-card-copy"
              />
            </div>
          </div>
        </div>
      )}

      {serverSide && (
        <div className="meta-card-row">
          <Server size={14} className="meta-row-icon server" />
          <div className="meta-card-body">
            <div className="meta-card-label-row">
              <span className="meta-card-label">
                {formatServerSideTitle(serverSide)}
              </span>
              <span className="signal-chip server">{serverSide.badge}</span>
            </div>
            <div className="meta-row-endpoint value-mono">
              {formatServerSideEndpoint(serverSide)}
            </div>
          </div>
        </div>
      )}

      {gateway && (
        <div className="meta-card-row">
          <Waypoints size={14} className="meta-row-icon gtg" />
          <div className="meta-card-body">
            <div className="meta-card-label-row">
              <span className="meta-card-label">Google Tag Gateway</span>
              <span className="signal-chip gtg">GTG</span>
            </div>
            <div className="meta-row-endpoint value-mono">
              {gateway.host}
              {gateway.pathPrefix}
            </div>
          </div>
        </div>
      )}

      {gtm && (
        <div className="meta-card-row">
          <Blocks size={14} className="meta-row-icon gtm" />
          <div className="meta-card-body">
            <div className="meta-card-label-row">
              <span className="meta-card-label">Sent via Google Tag Manager</span>
              <span className="signal-chip gtm">GTM</span>
              <span className="meta-card-hint">
                {formatGtmMethodLabel(gtm.method)}
              </span>
            </div>
            {gtm.containerId && (
              <div className="meta-card-val-row">
                <span className="meta-row-endpoint value-mono">
                  {gtm.containerId}
                </span>
                <CopyButton
                  getText={() => gtm.containerId!}
                  label="Copy GTM container ID"
                  className="meta-card-copy"
                />
              </div>
            )}
          </div>
        </div>
      )}

      {dedupEventId && (
        <div className="meta-card-row">
          <Link2 size={14} className="meta-row-icon dedup" />
          <div className="meta-card-body">
            <div className="meta-card-label-row">
              <span className="meta-card-label">CAPI Dedup Event ID</span>
              <span className="meta-card-hint">
                Pairs browser hit with server CAPI
              </span>
            </div>
            <div className="meta-card-val-row">
              <span className="meta-row-endpoint value-mono">
                {dedupEventId}
              </span>
              <CopyButton
                getText={() => dedupEventId}
                label="Copy CAPI deduplication event ID"
                className="meta-card-copy"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function DetailDecoded({
  request,
  isPurchase,
  serverSide,
  gateway,
  gtm,
  consent,
  dedupEventId,
}: {
  request: MarketingRequest;
  isPurchase: boolean;
  serverSide?: ServerSideInfo;
  gateway?: GatewayInfo;
  gtm?: GtmOriginInfo;
  consent?: ConsentInfo;
  dedupEventId?: string;
}) {
  const decoded = request.decoded!;
  const { meta } = decoded;
  const entityId =
    (typeof meta.measurementId === "string" && meta.measurementId) ||
    (typeof meta.conversionId === "string" && meta.conversionId) ||
    (typeof meta.pixelId === "string" && meta.pixelId) ||
    (typeof meta.projectId === "string" && meta.projectId) ||
    undefined;
  const entityLabel =
    typeof meta.measurementId === "string" && meta.measurementId
      ? "Measurement ID"
      : typeof meta.conversionId === "string" && meta.conversionId
        ? "Conversion ID"
        : typeof meta.projectId === "string" && meta.projectId
          ? "Project ID"
          : "Pixel ID";

  const showEcommerce = hasEcommerceContent(decoded.ecommerce);
  const standardParams = showEcommerce
    ? filterRedundantEcommerceParams(
        decoded.standardParameters,
        decoded.ecommerce,
        request.platform
      )
    : decoded.standardParameters;
  const customParams = showEcommerce
    ? filterRedundantEcommerceParams(
        decoded.customParameters,
        decoded.ecommerce,
        request.platform
      )
    : decoded.customParameters;

  return (
    <div className="decoded-view">
      {request.unknown && (
        <div className="unknown-card">
          <FileSearch size={18} />
          <div>
            <div className="unknown-title">Unknown request</div>
            <div className="unknown-desc">
              This request was captured, but its platform is not recognized
              yet. Open the Raw view to inspect it.
            </div>
          </div>
          <span className="unknown-url">{compactUrl(request.url, 40)}</span>
        </div>
      )}

      <DetailMetaCard
        platform={request.platform}
        entityLabel={entityLabel}
        entityId={entityId}
        serverSide={serverSide}
        gateway={gateway}
        gtm={gtm}
        dedupEventId={dedupEventId}
      />

      {consent && <ConsentSection consent={consent} />}

      {showEcommerce && decoded.ecommerce && (
        <EcommerceSection data={decoded.ecommerce} isPurchase={isPurchase} />
      )}
      <ParamSection title="Parameters" params={standardParams} />
      <ParamSection title="Context" params={decoded.contextParameters} />
      <ParamSection title="Custom parameters" params={customParams} />
    </div>
  );
}
