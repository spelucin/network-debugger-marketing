import { useState } from "react";
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  FileSearch,
  Link2,
  Server,
  Waypoints,
} from "lucide-react";
import type {
  GatewayInfo,
  MarketingRequest,
  Platform,
  ServerSideInfo,
} from "../../core/types";
import { PLATFORM_INFO } from "../../core/types";
import { bareName } from "../../definitions";
import { compactUrl, formatTime } from "../../core/url";
import { PlatformIcon, platformDotColor } from "./PlatformIcon";
import { ParamSection } from "./ParamSection";
import { EcommerceSection } from "./EcommerceSection";
import { RawSection } from "./RawSection";
import { CopyButton } from "./CopyButton";
import { Segmented } from "./Segmented";
import {
  filterRedundantEcommerceParams,
  hasEcommerceContent,
  isPurchaseRequest,
} from "../lib/ecommerce";
import {
  formatServerSideEndpoint,
  formatServerSideTitle,
  getDeduplicationEventId,
  getGatewayInfo,
  getServerSideInfo,
} from "../lib/signals";

interface Props {
  request: MarketingRequest;
  onBack: () => void;
  hasPrev?: boolean;
  hasNext?: boolean;
  onNavigate?: (delta: -1 | 1) => void;
}

export function Detail({
  request,
  onBack,
  hasPrev = false,
  hasNext = false,
  onNavigate,
}: Props) {
  const [mode, setMode] = useState<"decoded" | "raw">("decoded");
  const decoded = request.decoded;
  const gateway = getGatewayInfo(request);
  const serverSide = getServerSideInfo(request);
  const isPurchase = isPurchaseRequest(request);
  const dedupEventId = getDeduplicationEventId(request);
  const info = PLATFORM_INFO[request.platform];

  const copyParams = () => {
    if (!decoded) return "";
    const lines: string[] = [];
    for (const p of [
      ...decoded.standardParameters,
      ...decoded.customParameters,
      ...decoded.contextParameters,
    ]) {
      lines.push(`${bareName(decoded.platform, p.key)}: ${formatValue(p.value)}`);
    }
    if (decoded.ecommerce?.items.length) {
      lines.push(`items: ${decoded.ecommerce.items.length}`);
    }
    return lines.join("\n");
  };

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
        {decoded && (
          <CopyButton
            getText={copyParams}
            label="Copy decoded parameters"
            className="toolbar-copy"
          />
        )}
      </div>

      <div className="detail-body">
        {mode === "raw" || !decoded ? (
          <>
            {(serverSide || gateway) && (
              <div className="detail-raw-routing">
                <DetailMetaCard
                  platform={request.platform}
                  serverSide={serverSide}
                  gateway={gateway}
                />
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
  dedupEventId,
}: {
  platform: Platform;
  entityLabel?: string;
  entityId?: string;
  serverSide?: ServerSideInfo;
  gateway?: GatewayInfo;
  dedupEventId?: string;
}) {
  if (!entityId && !serverSide && !gateway && !dedupEventId) return null;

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
  dedupEventId,
}: {
  request: MarketingRequest;
  isPurchase: boolean;
  serverSide?: ServerSideInfo;
  gateway?: GatewayInfo;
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
        dedupEventId={dedupEventId}
      />

      {showEcommerce && decoded.ecommerce && (
        <EcommerceSection data={decoded.ecommerce} isPurchase={isPurchase} />
      )}
      <ParamSection title="Parameters" params={standardParams} />
      <ParamSection title="Context" params={decoded.contextParameters} />
      <ParamSection title="Custom parameters" params={customParams} />
    </div>
  );
}

function formatValue(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}
