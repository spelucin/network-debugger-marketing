import { useState } from "react";
import { ArrowLeft, ChevronDown, ChevronUp, FileSearch, Waypoints } from "lucide-react";
import type { MarketingRequest } from "../../core/types";
import { PLATFORM_INFO } from "../../core/types";
import { bareName } from "../../definitions";
import { compactUrl, formatTime } from "../../core/url";
import { PlatformIcon, platformDotColor } from "./PlatformIcon";
import { ParamSection } from "./ParamSection";
import { EcommerceSection } from "./EcommerceSection";
import { RawSection } from "./RawSection";
import { CopyButton } from "./CopyButton";
import { Segmented } from "./Segmented";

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
  const gateway = decoded?.gateway ?? request.gateway;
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
            {decoded?.eventName ?? "Unknown request"}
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
          <CopyButton getText={copyParams} label="Copy decoded parameters" className="toolbar-copy" />
        )}
      </div>

      <div className="detail-body">
        {gateway && (
          <div className="gateway-card">
            <Waypoints size={14} className="gateway-icon" />
            <div className="entity-text">
              <div className="entity-label">Google Tag Gateway</div>
              <div className="gateway-endpoint value-mono">
                {gateway.host}
                {gateway.pathPrefix}
              </div>
            </div>
          </div>
        )}
        {mode === "raw" || !decoded ? (
          <RawSection request={request} />
        ) : (
          <DetailDecoded request={request} />
        )}
      </div>
    </div>
  );
}

function DetailDecoded({ request }: { request: MarketingRequest }) {
  const decoded = request.decoded!;
  const { meta } = decoded;
  const entityId =
    (typeof meta.measurementId === "string" && meta.measurementId) ||
    (typeof meta.conversionId === "string" && meta.conversionId) ||
    (typeof meta.pixelId === "string" && meta.pixelId) ||
    (typeof meta.projectId === "string" && meta.projectId);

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

      {entityId && (
        <div className="entity-card">
          <span className="entity-dot" style={{ background: platformDotColor(request.platform) }} />
          <div className="entity-text">
            <div className="entity-label">
              {typeof meta.measurementId === "string"
                ? "Measurement ID"
                : typeof meta.conversionId === "string"
                  ? "Conversion ID"
                  : typeof meta.projectId === "string"
                    ? "Project ID"
                    : "Pixel ID"}
            </div>
            <div className="entity-id value-mono">{entityId}</div>
          </div>
        </div>
      )}

      <ParamSection title="Parameters" params={decoded.standardParameters} />
      {decoded.ecommerce && <EcommerceSection data={decoded.ecommerce} />}
      <ParamSection title="Context" params={decoded.contextParameters} />
      <ParamSection title="Custom parameters" params={decoded.customParameters} />
    </div>
  );
}

function formatValue(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}