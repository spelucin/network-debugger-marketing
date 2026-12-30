import { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Download,
  FileJson,
  FileSpreadsheet,
  FileText,
  Sparkles,
} from "lucide-react";
import type { DetectedPlatform, MarketingRequest } from "../../core/types";
import {
  buildAiExport,
  buildCsvExport,
  buildHumanExport,
  buildJsonExport,
  downloadFile,
  formatCharCount,
  type ExportScope,
} from "../lib/export";
import { copyText } from "./CopyButton";

interface Props {
  requests: MarketingRequest[];
  scope: ExportScope;
  totalTabCount?: number;
  detectedPlatforms?: DetectedPlatform[];
  variant?: "icon" | "toolbar";
  onFeedback?: (message: string) => void;
}

function slugifySegment(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
}

function buildFilenameBase(
  requests: MarketingRequest[],
  scope: ExportScope
): string {
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
  if (scope === "single" && requests[0]) {
    const r = requests[0];
    const platformSlug = slugifySegment(r.platform);
    const eventSlug = slugifySegment(r.eventName ?? "request");
    return `network-decoder-${platformSlug}-${eventSlug}-${stamp}`;
  }
  return `network-decoder-${stamp}`;
}

export function ExportMenu({
  requests,
  scope,
  totalTabCount,
  detectedPlatforms,
  variant = "icon",
  onFeedback,
}: Props) {
  const [open, setOpen] = useState(false);
  const [justCopied, setJustCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const flashCopied = () => {
    setJustCopied(true);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setJustCopied(false);
      copyTimerRef.current = null;
    }, 1400);
  };

  const count = requests.length;
  const isFilteredSubset =
    scope === "filtered" &&
    totalTabCount !== undefined &&
    totalTabCount !== count;

  const targetSummary =
    scope === "single"
      ? requests[0]?.decoded?.eventName ?? requests[0]?.eventName ?? "request"
      : `${count} request${count === 1 ? "" : "s"}`;

  const scopeHeader =
    scope === "single"
      ? "Selected request"
      : isFilteredSubset
        ? `Filtered · ${count} of ${totalTabCount}`
        : `Tab log · ${count} request${count === 1 ? "" : "s"}`;

  const handleAction = (kind: "human" | "ai" | "json" | "csv") => {
    if (count === 0) return;
    const ctx = { scope, totalTabCount, detectedPlatforms };

    if (kind === "human") {
      const md = buildHumanExport(requests, ctx);
      copyText(md);
      flashCopied();
      onFeedback?.(
        `Copied for human · ${targetSummary} (${formatCharCount(md.length)})`
      );
    } else if (kind === "ai") {
      const { text, truncatedCount } = buildAiExport(requests, ctx);
      copyText(text);
      flashCopied();
      const truncNote =
        truncatedCount > 0 ? `, ${truncatedCount} capped` : "";
      onFeedback?.(
        `Copied for AI · ${targetSummary} (${formatCharCount(text.length)}${truncNote})`
      );
    } else if (kind === "json") {
      const filename = `${buildFilenameBase(requests, scope)}.json`;
      downloadFile(filename, buildJsonExport(requests), "application/json");
      onFeedback?.(`Downloaded ${filename}`);
    } else {
      const filename = `${buildFilenameBase(requests, scope)}.csv`;
      downloadFile(filename, buildCsvExport(requests), "text/csv");
      onFeedback?.(`Downloaded ${filename}`);
    }

    setOpen(false);
  };

  const triggerTitle =
    scope === "single"
      ? "Copy or export this request"
      : isFilteredSubset
        ? `Copy or export ${count} filtered requests`
        : "Copy or export network log";

  return (
    <div className={`menu-wrap ${variant === "toolbar" ? "toolbar-export" : ""}`}>
      {variant === "toolbar" ? (
        <button
          type="button"
          className={`export-toolbar-btn ${justCopied ? "copied" : ""}`}
          onClick={() => setOpen((v) => !v)}
          disabled={count === 0}
          title={triggerTitle}
          aria-label={triggerTitle}
          aria-haspopup="menu"
          aria-expanded={open}
        >
          {justCopied ? <Check size={12} /> : <Download size={12} />}
          <span>{justCopied ? "Copied" : "Export"}</span>
          <ChevronDown
            size={11}
            className={`export-toolbar-caret ${open ? "open" : ""}`}
          />
        </button>
      ) : (
        <button
          type="button"
          className={`icon-btn ${justCopied ? "copied" : ""}`}
          onClick={() => setOpen((v) => !v)}
          disabled={count === 0}
          title={triggerTitle}
          aria-label={triggerTitle}
          aria-haspopup="menu"
          aria-expanded={open}
        >
          {justCopied ? <Check size={14} /> : <Download size={14} />}
        </button>
      )}

      {open && (
        <>
          <div className="menu-backdrop" onClick={() => setOpen(false)} />
          <div className="menu export-menu" role="menu">
            <div className="menu-scope">{scopeHeader}</div>

            <div className="menu-label">Copy to clipboard</div>
            <button
              type="button"
              role="menuitem"
              onClick={() => handleAction("human")}
            >
              <span className="menu-icon">
                <FileText size={14} />
              </span>
              <span>Copy for human</span>
              <span className="menu-hint">Markdown</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => handleAction("ai")}
            >
              <span className="menu-icon">
                <Sparkles size={14} />
              </span>
              <span>Copy for AI</span>
              <span className="menu-hint">agent JSON</span>
            </button>

            <div className="menu-divider" role="separator" />

            <div className="menu-label">Download file</div>
            <button
              type="button"
              role="menuitem"
              onClick={() => handleAction("json")}
            >
              <span className="menu-icon">
                <FileJson size={14} />
              </span>
              <span>JSON</span>
              <span className="menu-hint">.json</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => handleAction("csv")}
            >
              <span className="menu-icon">
                <FileSpreadsheet size={14} />
              </span>
              <span>CSV</span>
              <span className="menu-hint">.csv</span>
            </button>
          </div>
        </>
      )}
    </div>
  );
}
