import type {
  ConsentInfo,
  DetectedPlatform,
  EcommerceData,
  GatewayInfo,
  GtmOriginInfo,
  MarketingRequest,
  Parameter,
  Platform,
  ServerSideInfo,
} from "../../core/types";
import { PLATFORM_INFO } from "../../core/types";
import { formatMoney, formatTime, formatTimeShort } from "../../core/url";
import { bareName } from "../../definitions";
import {
  filterRedundantEcommerceParams,
  getItemExtraAttributes,
  hasEcommerceContent,
  isPurchaseRequest,
} from "./ecommerce";
import { requestId } from "./filters";
import {
  formatConsentBadgeLabel,
  formatGtmMethodLabel,
  formatServerSideEndpoint,
  formatServerSideTitle,
  getConsentInfo,
  getDeduplicationEventId,
  getGatewayInfo,
  getGtmInfo,
  getServerSideInfo,
} from "./signals";

export type ExportScope = "tab" | "filtered" | "single";

export interface ExportContext {
  scope?: ExportScope;
  totalTabCount?: number;
  detectedPlatforms?: DetectedPlatform[];
  version?: string;
  exportedAt?: Date;
}

export interface ExportRow {
  timestamp: number;
  time: string;
  platform: string;
  event: string;
  method: string;
  id: string;
  via_gtm: string;
  consent: string;
  is_purchase: boolean;
  transaction_id: string;
  value: string;
  currency: string;
  items_count: number;
  dedup_event_id: string;
  routing: string;
  url: string;
}

export interface AiExportResult {
  text: string;
  truncatedCount: number;
}

const HUMAN_STRING_CAP = 300;
const HUMAN_RAW_BODY_CAP = 1000;

const AI_STRING_CAP = 240;
const AI_ARRAY_CAP = 25;
const AI_EVENT_CHAR_CAP = 6000;
const AI_MIN_FOLD_RUN = 3;
const AI_MAX_FOLD_RUN = 25;

const LOW_SIGNAL_KEYS = new Set([
  "timestamp",
  "time",
  "ts",
  "cid",
  "sid",
  "session_id",
  "request_id",
  "_p",
  "_s",
  "gtm",
  "tid",
  "cb",
  "rnd",
  "random",
  "et",
]);

function sortChronological(requests: MarketingRequest[]): MarketingRequest[] {
  return [...requests].sort((a, b) => a.timestamp - b.timestamp);
}

function resolveVersion(override?: string): string {
  if (override) return override;
  try {
    return chrome.runtime.getManifest().version || "unknown";
  } catch {
    return "unknown";
  }
}

function paramValue(request: MarketingRequest, name: string): string {
  const decoded = request.decoded;
  if (!decoded) return "";
  for (const p of [
    ...decoded.standardParameters,
    ...decoded.customParameters,
  ]) {
    if (bareName(decoded.platform, p.key) === name) {
      return p.value === undefined || p.value === null ? "" : String(p.value);
    }
  }
  if (decoded.ecommerce) {
    const e = decoded.ecommerce;
    if (name === "transaction_id" && e.transaction_id) return e.transaction_id;
    if (name === "value" && e.value !== undefined) return String(e.value);
    if (name === "currency" && e.currency) return e.currency;
  }
  return "";
}

function describeRouting(request: MarketingRequest): string {
  const parts: string[] = [];
  const ss = getServerSideInfo(request);
  const gtg = getGatewayInfo(request);
  if (ss) {
    parts.push(ss.provider ? `${ss.badge} (${ss.provider})` : ss.badge);
  }
  if (gtg) {
    parts.push("GTG");
  }
  return parts.length > 0 ? parts.join(" + ") : "Direct";
}

function hostAndPath(url: string): string {
  try {
    const u = new URL(url);
    return `${u.hostname}${u.pathname}`;
  } catch {
    return url;
  }
}

export function formatSpanMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0ms";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1).replace(/\.0$/, "")}s`;
  const m = Math.floor(ms / 60_000);
  const s = Math.round((ms % 60_000) / 1000);
  return s > 0 ? `${m}m ${s}s` : `${m}m`;
}

export function formatCharCount(chars: number): string {
  if (chars >= 1_000_000) return `${(chars / 1_000_000).toFixed(1)}M chars`;
  if (chars >= 1_000) {
    return `${(chars / 1_000).toFixed(1).replace(/\.0$/, "")}K chars`;
  }
  return `${chars} char${chars === 1 ? "" : "s"}`;
}

export function toExportRows(requests: MarketingRequest[]): ExportRow[] {
  return sortChronological(requests).map((r) => {
    const gtm = getGtmInfo(r);
    const consent = getConsentInfo(r);
    return {
      timestamp: r.timestamp,
      time: formatTimeShort(r.timestamp),
      platform: r.platform,
      event: r.eventName ?? "",
      method: r.method,
      id: requestId(r),
      via_gtm: gtm ? (gtm.containerId ?? "true") : "",
      consent: consent ? consent.overall : "",
      is_purchase: isPurchaseRequest(r),
      transaction_id: paramValue(r, "transaction_id"),
      value: paramValue(r, "value"),
      currency: paramValue(r, "currency"),
      items_count: r.decoded?.ecommerce?.items.length ?? 0,
      dedup_event_id: getDeduplicationEventId(r) ?? "",
      routing: describeRouting(r),
      url: r.url,
    };
  });
}

/** Normalized JSON export: decoded meaning, routing signals, and raw fallback. */
export function buildJsonExport(requests: MarketingRequest[]): string {
  const payload = sortChronological(requests).map((r) => {
    const decoded = r.decoded;
    const parameters: Record<string, unknown> = {};
    const context: Record<string, unknown> = {};
    const custom: Record<string, unknown> = {};
    for (const p of decoded?.standardParameters ?? []) parameters[p.key] = p.value;
    for (const p of decoded?.contextParameters ?? []) context[p.key] = p.value;
    for (const p of decoded?.customParameters ?? []) custom[p.key] = p.value;

    const entityId = requestId(r) || undefined;
    const purchase = isPurchaseRequest(r);
    const dedupEventId = getDeduplicationEventId(r);
    const serverSide = getServerSideInfo(r);
    const gateway = getGatewayInfo(r);
    const gtm = getGtmInfo(r);
    const consent = getConsentInfo(r);
    const includeRawFallback = !decoded || r.unknown;

    return {
      platform: r.platform,
      platform_label: PLATFORM_INFO[r.platform].label,
      event: r.eventName,
      method: r.method,
      timestamp: r.timestamp,
      time: formatTimeShort(r.timestamp),
      entity_id: entityId,
      measurement_id:
        typeof decoded?.meta.measurementId === "string"
          ? decoded.meta.measurementId
          : undefined,
      pixel_id:
        typeof decoded?.meta.pixelId === "string"
          ? decoded.meta.pixelId
          : undefined,
      conversion_id:
        typeof decoded?.meta.conversionId === "string"
          ? decoded.meta.conversionId
          : undefined,
      project_id:
        typeof decoded?.meta.projectId === "string"
          ? decoded.meta.projectId
          : undefined,
      is_purchase: purchase ? true : undefined,
      dedup_event_id: dedupEventId,
      via_gtm: gtm ? true : undefined,
      gtm,
      consent,
      server_side: serverSide,
      gateway,
      parameters,
      custom_parameters: custom,
      context,
      ecommerce: decoded?.ecommerce,
      ...(includeRawFallback && Object.keys(r.queryParams).length > 0
        ? { query_params: r.queryParams }
        : {}),
      ...(includeRawFallback && (r.body !== undefined || r.bodyText)
        ? { raw_body: r.body ?? r.bodyText }
        : {}),
      url: r.url,
    };
  });
  return JSON.stringify(payload, null, 2);
}

/**
 * Prevents spreadsheet formula injection (Excel / Google Sheets / LibreOffice)
 * on page-controlled strings starting with =, +, -, @, tab, or CR, while
 * leaving genuine negative numeric strings (e.g. "-15.99") untouched.
 */
function sanitizeSpreadsheetCell(value: string): string {
  if (!value) return value;
  if (/^-(\d+(\.\d+)?|\.\d+)$/.test(value)) return value;
  if (/^[=+\-@\t\r]/.test(value)) return `'${value}`;
  return value;
}

function csvEscape(value: string): string {
  const safe = sanitizeSpreadsheetCell(value);
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildCsvExport(requests: MarketingRequest[]): string {
  const rows = toExportRows(requests);
  const header = [
    "timestamp",
    "time",
    "platform",
    "event",
    "method",
    "id",
    "via_gtm",
    "consent",
    "is_purchase",
    "transaction_id",
    "value",
    "currency",
    "items_count",
    "dedup_event_id",
    "routing",
    "url",
  ];
  const lines = [header.join(",")];
  for (const row of rows) {
    lines.push(
      [
        row.timestamp,
        row.time,
        csvEscape(row.platform),
        csvEscape(row.event),
        csvEscape(row.method),
        csvEscape(row.id),
        csvEscape(row.via_gtm),
        csvEscape(row.consent),
        row.is_purchase ? "true" : "false",
        csvEscape(row.transaction_id),
        csvEscape(row.value),
        csvEscape(row.currency),
        row.items_count,
        csvEscape(row.dedup_event_id),
        csvEscape(row.routing),
        csvEscape(row.url),
      ].join(",")
    );
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Copy for Human — clean, structured Markdown for Slack / Notion / Jira / Docs
// ---------------------------------------------------------------------------

function escapeMdCell(value: string): string {
  if (!value) return "—";
  return value.replace(/\|/g, "\\|").replace(/[\r\n]+/g, " ").trim() || "—";
}

function formatHumanScalar(value: unknown, cap = HUMAN_STRING_CAP): string {
  if (value === undefined || value === null || value === "") return "_empty_";
  const raw =
    typeof value === "object" ? safeJsonStringify(value) : String(value);
  const singleLine = raw.replace(/[\r\n]+/g, " ").trim();
  if (singleLine.length > cap) {
    return `\`${singleLine.slice(0, cap)}…\` _(+${singleLine.length - cap} chars)_`;
  }
  return `\`${singleLine}\``;
}

function summarizeSignals(r: MarketingRequest): string[] {
  const tags: string[] = [];
  if (isPurchaseRequest(r)) tags.push("Purchase");
  const gtm = getGtmInfo(r);
  if (gtm) tags.push(gtm.containerId ? `GTM (${gtm.containerId})` : "GTM");
  const consent = getConsentInfo(r);
  if (consent) tags.push(formatConsentBadgeLabel(consent));
  const ss = getServerSideInfo(r);
  if (ss) tags.push(ss.provider ? `${ss.badge} (${ss.provider})` : ss.badge);
  if (getGatewayInfo(r)) tags.push("GTG");
  if (getDeduplicationEventId(r)) tags.push("CAPI Dedup");
  return tags;
}

function summarizeValueCell(r: MarketingRequest): string {
  const e = r.decoded?.ecommerce;
  if (!e) return "—";
  if (e.value !== undefined) {
    const formatted = formatMoney(e.value, e.currency);
    return e.currency ? `${formatted} ${e.currency.toUpperCase()}` : formatted;
  }
  if (e.items.length > 0) {
    return `${e.items.length} item${e.items.length === 1 ? "" : "s"}`;
  }
  return "—";
}

function renderHumanEcommerce(
  data: EcommerceData,
  isPurchase: boolean
): string[] {
  const lines: string[] = [];
  const metaParts: string[] = [];
  if (data.value !== undefined) {
    const label = isPurchase ? "Order total" : "Value";
    const money = formatMoney(data.value, data.currency);
    metaParts.push(
      `**${label}:** ${money}${data.currency ? ` (${data.currency.toUpperCase()})` : ""}`
    );
  }
  if (data.transaction_id) {
    metaParts.push(`**Transaction:** \`${data.transaction_id}\``);
  }
  if (typeof data.shipping === "number") {
    metaParts.push(`**Shipping:** ${formatMoney(data.shipping, data.currency)}`);
  }
  if (typeof data.tax === "number") {
    metaParts.push(`**Tax:** ${formatMoney(data.tax, data.currency)}`);
  }
  if (data.coupon) {
    metaParts.push(`**Coupon:** \`${data.coupon}\``);
  }
  if (data.affiliation) {
    metaParts.push(`**Affiliation:** ${data.affiliation}`);
  }

  lines.push("**Ecommerce**");
  if (metaParts.length > 0) {
    lines.push(`- ${metaParts.join(" · ")}`);
  }
  for (let i = 0; i < data.items.length; i++) {
    const item = data.items[i]!;
    const itemCurrency = item.currency ?? data.currency;
    const title = item.item_name || item.item_id || `Item ${i + 1}`;
    const qualifiers: string[] = [];
    if (item.item_id && item.item_id !== title) qualifiers.push(`\`${item.item_id}\``);
    if (item.item_variant) qualifiers.push(item.item_variant);
    if (item.brand) qualifiers.push(item.brand);
    if (item.category) qualifiers.push(item.category);

    const qty = typeof item.quantity === "number" ? item.quantity : 1;
    let priceStr = "";
    if (typeof item.price === "number") {
      const unit = formatMoney(item.price, itemCurrency);
      priceStr =
        qty !== 1
          ? ` — Qty ${qty} × ${unit} = ${formatMoney(item.price * qty, itemCurrency)}`
          : ` — ${unit}`;
    } else if (item.quantity !== undefined) {
      priceStr = ` — Qty ${item.quantity}`;
    }

    const extraAttrs = getItemExtraAttributes(item);
    const extraSuffix =
      extraAttrs.length > 0
        ? ` _(${extraAttrs.map((a) => `${a.label}: ${String(a.value)}`).join(", ")})_`
        : "";

    lines.push(
      `  ${i + 1}. **${title}**${qualifiers.length > 0 ? ` (${qualifiers.join(" · ")})` : ""}${priceStr}${extraSuffix}`
    );
  }
  return lines;
}

function renderHumanParamGroup(
  heading: string,
  params: Parameter[],
  platform: Platform,
  isCustom = false
): string[] {
  const nonEmpty = params.filter(
    (p) => p.value !== undefined && p.value !== null && p.value !== ""
  );
  if (nonEmpty.length === 0) return [];
  const lines = [`**${heading}**`];
  for (const p of nonEmpty) {
    const bare = bareName(platform, p.key);
    if (isCustom) {
      lines.push(`- \`${bare}\`: ${formatHumanScalar(p.value)}`);
    } else {
      const keyTag =
        bare.toLowerCase() !== p.label.toLowerCase() ? ` (\`${bare}\`)` : "";
      lines.push(`- **${p.label}**${keyTag}: ${formatHumanScalar(p.value)}`);
    }
  }
  return lines;
}

function renderHumanEventSection(
  request: MarketingRequest,
  index: number,
  isSingle: boolean
): string {
  const info = PLATFORM_INFO[request.platform];
  const eventTitle = request.decoded?.eventName ?? request.eventName ?? "Unknown request";
  const headingPrefix = isSingle ? "#" : `### ${index}.`;
  const lines: string[] = [`${headingPrefix} ${info.label} — ${eventTitle}`, ""];

  const id = requestId(request);
  const purchase = isPurchaseRequest(request);
  const ss = getServerSideInfo(request);
  const gtg = getGatewayInfo(request);
  const gtm = getGtmInfo(request);
  const consent = getConsentInfo(request);
  const dedup = getDeduplicationEventId(request);

  const metaBits = [
    `**Time:** \`${formatTime(request.timestamp)}\``,
    `**Method:** \`${request.method}\``,
  ];
  if (id) metaBits.push(`**ID:** \`${id}\``);
  if (purchase) metaBits.push("**Conversion:** `Purchase`");
  lines.push(`- ${metaBits.join(" · ")}`);
  lines.push(`- **Endpoint:** \`${hostAndPath(request.url)}\``);

  if (gtm) {
    lines.push(
      `- **Google Tag Manager:** ${gtm.containerId ? `\`${gtm.containerId}\` · ` : ""}${formatGtmMethodLabel(gtm.method)}`
    );
  }
  if (consent) {
    const sigSummary =
      consent.signals.length > 0
        ? ` — ${consent.signals.map((s) => `\`${s.key}: ${s.status}\``).join(", ")}`
        : "";
    lines.push(
      `- **Consent Mode:** ${consent.protocol} (\`${consent.overall}\`${consent.cookielessPing ? ", cookieless ping" : ""})${sigSummary}`
    );
  }

  if (ss) {
    lines.push(
      `- **Server-Side:** ${formatServerSideTitle(ss)} (\`${formatServerSideEndpoint(ss)}\`)`
    );
  }
  if (gtg) {
    lines.push(
      `- **Gateway:** Google Tag Gateway (\`${gtg.host}${gtg.pathPrefix}\`)`
    );
  }
  if (dedup) {
    lines.push(`- **CAPI Dedup Event ID:** \`${dedup}\``);
  }

  const decoded = request.decoded;
  if (decoded && !request.unknown) {
    const showEcom = hasEcommerceContent(decoded.ecommerce);
    if (showEcom && decoded.ecommerce) {
      lines.push("", ...renderHumanEcommerce(decoded.ecommerce, purchase));
    }

    const standard = showEcom
      ? filterRedundantEcommerceParams(
          decoded.standardParameters,
          decoded.ecommerce,
          request.platform
        )
      : decoded.standardParameters;
    const custom = showEcom
      ? filterRedundantEcommerceParams(
          decoded.customParameters,
          decoded.ecommerce,
          request.platform
        )
      : decoded.customParameters;

    const stdLines = renderHumanParamGroup(
      "Parameters",
      standard,
      request.platform
    );
    if (stdLines.length > 0) lines.push("", ...stdLines);

    const customLines = renderHumanParamGroup(
      "Custom parameters",
      custom,
      request.platform,
      true
    );
    if (customLines.length > 0) lines.push("", ...customLines);

    const ctxLines = renderHumanParamGroup(
      "Context",
      decoded.contextParameters,
      request.platform
    );
    if (ctxLines.length > 0) lines.push("", ...ctxLines);
  } else {
    lines.push(`- **URL:** \`${request.url}\``);
    const qEntries = Object.entries(request.queryParams);
    if (qEntries.length > 0) {
      lines.push("", "**Query parameters**");
      for (const [k, v] of qEntries) {
        const val = Array.isArray(v) ? v.join(", ") : v;
        lines.push(`- \`${k}\`: ${formatHumanScalar(val)}`);
      }
    }
    const rawBody =
      request.bodyText ??
      (request.body !== undefined ? safeJsonStringify(request.body, 2) : "");
    if (rawBody) {
      const clipped =
        rawBody.length > HUMAN_RAW_BODY_CAP
          ? `${rawBody.slice(0, HUMAN_RAW_BODY_CAP)}\n… [+${rawBody.length - HUMAN_RAW_BODY_CAP} chars truncated]`
          : rawBody;
      lines.push("", "**Body**", "```", clipped, "```");
    }
  }

  return lines.join("\n");
}

/**
 * Human-friendly Markdown report ready to paste into Slack, Notion, Linear,
 * Jira, GitHub Issues/PRs, or documentation.
 */
export function buildHumanExport(
  requests: MarketingRequest[],
  ctx: ExportContext = {}
): string {
  if (requests.length === 0) {
    return "# Network Decoder\n\n_No requests captured._";
  }

  const sorted = sortChronological(requests);
  const scope: ExportScope = ctx.scope ?? "tab";

  if (scope === "single" && sorted.length === 1) {
    return renderHumanEventSection(sorted[0]!, 1, true);
  }

  const now = ctx.exportedAt ?? new Date();
  const capturedIso = now.toISOString().replace("T", " ").slice(0, 19) + " UTC";
  const firstTs = sorted[0]!.timestamp;
  const lastTs = sorted[sorted.length - 1]!.timestamp;
  const spanMs = Math.max(0, lastTs - firstTs);

  const platformCounts = new Map<Platform, number>();
  for (const r of sorted) {
    platformCounts.set(r.platform, (platformCounts.get(r.platform) ?? 0) + 1);
  }
  const platformSummary = [...platformCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([p, c]) => `${PLATFORM_INFO[p].shortLabel} (${c})`)
    .join(", ");

  const isFiltered =
    scope === "filtered" &&
    ctx.totalTabCount !== undefined &&
    ctx.totalTabCount !== sorted.length;
  const title = isFiltered
    ? `# Network Decoder — Filtered Capture (${sorted.length} of ${ctx.totalTabCount})`
    : "# Network Decoder — Marketing Capture";

  const out: string[] = [
    title,
    "",
    `**Captured:** ${capturedIso} · **Requests:** ${sorted.length} · **Platforms:** ${platformSummary} · **Span:** ${formatSpanMs(spanMs)}`,
  ];

  // Surface SDKs detected on the page even if zero beacons fired.
  const idleSdks = (ctx.detectedPlatforms ?? []).filter(
    (dp) =>
      !platformCounts.has(dp.platform) &&
      dp.scriptIds.length > 0
  );
  if (idleSdks.length > 0) {
    const sdkList = idleSdks
      .map(
        (dp) =>
          `${PLATFORM_INFO[dp.platform].label} (${dp.scriptIds.join(", ")})`
      )
      .join(", ");
    out.push(`**Loaded SDKs (0 beacons in view):** ${sdkList}`);
  }

  out.push(
    "",
    "## Timeline",
    "",
    "| # | Time | Δ | Platform | ID | Event | Signals | Value |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |"
  );

  for (let i = 0; i < sorted.length; i++) {
    const r = sorted[i]!;
    const delta =
      i === 0 ? "0ms" : `+${formatSpanMs(r.timestamp - firstTs)}`;
    const signals = summarizeSignals(r).join(", ");
    out.push(
      `| ${i + 1} | ${formatTimeShort(r.timestamp)} | ${delta} | ${escapeMdCell(
        PLATFORM_INFO[r.platform].shortLabel
      )} | ${escapeMdCell(requestId(r))} | ${escapeMdCell(
        r.eventName ?? "Unknown request"
      )} | ${escapeMdCell(signals)} | ${escapeMdCell(summarizeValueCell(r))} |`
    );
  }

  out.push("", "## Event Details");
  for (let i = 0; i < sorted.length; i++) {
    out.push("", renderHumanEventSection(sorted[i]!, i + 1, false));
  }

  return out.join("\n");
}

// ---------------------------------------------------------------------------
// Copy for AI / Agent — token-efficient self-describing sparse JSON
// ---------------------------------------------------------------------------

interface TruncationState {
  modified: boolean;
  ancestors: WeakSet<object>;
}

function safeJsonStringify(value: unknown, space?: number): string {
  const ancestors = new WeakSet<object>();
  try {
    return JSON.stringify(
      value,
      function (_key, val: unknown) {
        if (typeof val === "bigint") return val.toString();
        if (typeof val === "object" && val !== null) {
          if (ancestors.has(this as object) && val === this) return "[Circular]";
          if (ancestors.has(val)) return "[Circular]";
          ancestors.add(val);
        }
        return val;
      },
      space
    );
  } catch {
    return String(value);
  }
}

function truncateAiValue(value: unknown, state: TruncationState): unknown {
  if (typeof value === "string") {
    if (value.length > AI_STRING_CAP) {
      state.modified = true;
      return {
        _trunc: value.length - AI_STRING_CAP,
        prefix: value.slice(0, AI_STRING_CAP),
      };
    }
    return value;
  }
  if (typeof value === "bigint") {
    return value.toString();
  }
  if (Array.isArray(value)) {
    if (state.ancestors.has(value)) return "[Circular]";
    state.ancestors.add(value);
    let out: unknown[];
    if (value.length > AI_ARRAY_CAP) {
      state.modified = true;
      out = value
        .slice(0, AI_ARRAY_CAP)
        .map((item) => truncateAiValue(item, state));
      out.push({ _trunc_items: value.length - AI_ARRAY_CAP });
    } else {
      out = value.map((item) => truncateAiValue(item, state));
    }
    state.ancestors.delete(value);
    return out;
  }
  if (value && typeof value === "object") {
    if (state.ancestors.has(value)) return "[Circular]";
    state.ancestors.add(value);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v === undefined) continue;
      out[k] = truncateAiValue(v, state);
    }
    state.ancestors.delete(value);
    return out;
  }
  return value;
}

function paramsToBareRecord(
  params: Parameter[],
  platform: Platform
): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  for (const p of params) {
    if (p.value === undefined || p.value === null || p.value === "") continue;
    const bare = bareName(platform, p.key);
    const targetKey = Object.prototype.hasOwnProperty.call(out, bare)
      ? p.key
      : bare;
    out[targetKey] = p.value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function cleanAiEcommerce(
  data: EcommerceData | undefined
): Record<string, unknown> | undefined {
  if (!hasEcommerceContent(data)) return undefined;
  const out: Record<string, unknown> = {};
  if (data.value !== undefined) out.value = data.value;
  if (data.currency) out.currency = data.currency;
  if (data.transaction_id) out.transaction_id = data.transaction_id;
  if (typeof data.shipping === "number") out.shipping = data.shipping;
  if (typeof data.tax === "number") out.tax = data.tax;
  if (data.coupon) out.coupon = data.coupon;
  if (data.affiliation) out.affiliation = data.affiliation;
  if (data.items.length > 0) {
    out.items = data.items.map((item) => {
      const cleanItem: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(item)) {
        if (v !== undefined && v !== null && v !== "") cleanItem[k] = v;
      }
      return cleanItem;
    });
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

interface LogicalAiEvent {
  origIndex: number;
  platform: Platform;
  eventName: string;
  deltaMs: number;
  method: string;
  endpoint: string;
  id?: string;
  isPurchase: boolean;
  dedupId?: string;
  gtm?: GtmOriginInfo;
  consent?: ConsentInfo;
  serverSide?: ServerSideInfo;
  gateway?: GatewayInfo;
  ecom?: unknown;
  p?: Record<string, unknown>;
  cp?: Record<string, unknown>;
  ctx?: Record<string, unknown>;
  raw?: Record<string, unknown>;
  layer1Modified: boolean;
  foldSignature: string;
}

function isCollapsibleAiPair(a: LogicalAiEvent, b: LogicalAiEvent): boolean {
  return a.foldSignature === b.foldSignature;
}

function collectVaryingKeys(run: LogicalAiEvent[]): {
  vary?: string[];
  varyLow?: string[];
} {
  if (run.length < 2) return {};
  const lead = run[0]!;
  const sections = ["p", "cp", "ctx", "ecom", "raw"] as const;
  const varied = new Set<string>();

  for (let i = 1; i < run.length; i++) {
    const cur = run[i]!;
    for (const sec of sections) {
      const a = lead[sec] as Record<string, unknown> | undefined;
      const b = cur[sec] as Record<string, unknown> | undefined;
      if (!a && !b) continue;
      const keys = new Set([
        ...Object.keys(a ?? {}),
        ...Object.keys(b ?? {}),
      ]);
      for (const k of keys) {
        if (safeJsonStringify(a?.[k]) !== safeJsonStringify(b?.[k])) {
          varied.add(`${sec}.${k}`);
        }
      }
    }
  }

  if (varied.size === 0) return {};
  const high: string[] = [];
  const low: string[] = [];
  for (const key of varied) {
    const leaf = key.split(".").pop()?.toLowerCase() ?? "";
    if (LOW_SIGNAL_KEYS.has(leaf)) low.push(key);
    else high.push(key);
  }
  return {
    ...(high.length > 0 ? { vary: high } : {}),
    ...(low.length > 0 ? { varyLow: low } : {}),
  };
}

/**
 * Token-efficient, self-describing JSON payload designed for LLMs and
 * coding/QA agents (Claude, ChatGPT, Gemini, Cursor, Antigravity).
 */
export function buildAiExport(
  requests: MarketingRequest[],
  ctx: ExportContext = {}
): AiExportResult {
  const sorted = sortChronological(requests);
  const scope: ExportScope = ctx.scope ?? "tab";
  const now = ctx.exportedAt ?? new Date();
  const firstTs = sorted[0]?.timestamp;
  const lastTs = sorted[sorted.length - 1]?.timestamp;
  const spanMs =
    firstTs !== undefined && lastTs !== undefined
      ? Math.max(0, lastTs - firstTs)
      : 0;

  // Platform directory: exported hit counts + any SDK loader IDs detected on the tab.
  const hitCounts = new Map<Platform, number>();
  for (const r of sorted) {
    hitCounts.set(r.platform, (hitCounts.get(r.platform) ?? 0) + 1);
  }
  const detectedByPlatform = new Map<Platform, DetectedPlatform>();
  for (const dp of ctx.detectedPlatforms ?? []) {
    detectedByPlatform.set(dp.platform, dp);
  }

  const platforms: Record<
    string,
    { name: string; hits: number; scriptIds?: string[] }
  > = {};
  const allPlatforms = new Set<Platform>([
    ...hitCounts.keys(),
    ...(scope !== "single" ? detectedByPlatform.keys() : []),
  ]);
  for (const p of allPlatforms) {
    const hits = hitCounts.get(p) ?? 0;
    const scriptIds = detectedByPlatform.get(p)?.scriptIds ?? [];
    if (hits === 0 && scriptIds.length === 0) continue;
    platforms[p] = {
      name: PLATFORM_INFO[p].label,
      hits,
      ...(scriptIds.length > 0 ? { scriptIds } : {}),
    };
  }

  // Pass 1: build logical events with Layer 1 string/array truncation.
  const logical: LogicalAiEvent[] = sorted.map((r, idx) => {
    const decoded = r.decoded;
    const showEcom = hasEcommerceContent(decoded?.ecommerce);
    const stdSource = decoded
      ? showEcom
        ? filterRedundantEcommerceParams(
            decoded.standardParameters,
            decoded.ecommerce,
            r.platform
          )
        : decoded.standardParameters
      : [];
    const customSource = decoded
      ? showEcom
        ? filterRedundantEcommerceParams(
            decoded.customParameters,
            decoded.ecommerce,
            r.platform
          )
        : decoded.customParameters
      : [];

    const rawEcom = cleanAiEcommerce(decoded?.ecommerce);
    const rawP = paramsToBareRecord(stdSource, r.platform);
    const rawCp = paramsToBareRecord(customSource, r.platform);
    const rawCtx = decoded
      ? paramsToBareRecord(decoded.contextParameters, r.platform)
      : undefined;

    let rawFallback: Record<string, unknown> | undefined;
    if (!decoded || r.unknown) {
      rawFallback = { url: r.url };
      if (Object.keys(r.queryParams).length > 0) {
        rawFallback.query = r.queryParams;
      }
      if (r.body !== undefined) {
        rawFallback.body = r.body;
      } else if (r.bodyText) {
        rawFallback.body = r.bodyText;
      }
    }

    const state: TruncationState = {
      modified: false,
      ancestors: new WeakSet<object>(),
    };
    const ecom = rawEcom
      ? truncateAiValue(rawEcom, state)
      : undefined;
    const p = rawP
      ? (truncateAiValue(rawP, state) as Record<string, unknown>)
      : undefined;
    const cp = rawCp
      ? (truncateAiValue(rawCp, state) as Record<string, unknown>)
      : undefined;
    const ctxParams = rawCtx
      ? (truncateAiValue(rawCtx, state) as Record<string, unknown>)
      : undefined;
    const raw = rawFallback
      ? (truncateAiValue(rawFallback, state) as Record<string, unknown>)
      : undefined;

    const id = requestId(r) || undefined;
    const isPurchase = isPurchaseRequest(r);
    const dedupId = getDeduplicationEventId(r);
    const gtm = getGtmInfo(r);
    const consent = getConsentInfo(r);
    const serverSide = getServerSideInfo(r);
    const gateway = getGatewayInfo(r);
    const eventName = decoded?.eventName ?? r.eventName ?? "unknown";
    const endpoint = hostAndPath(r.url);

    // Do not fold conversion purchases or CAPI-deduplicated hits so every
    // transaction stays individually visible to the agent.
    const foldSignature =
      isPurchase || dedupId
        ? `unique:${idx}`
        : safeJsonStringify([
            r.platform,
            eventName,
            r.method,
            endpoint,
            id ?? "",
            gtm ?? null,
            consent?.overall ?? null,
            serverSide ?? null,
            gateway ?? null,
          ]);

    return {
      origIndex: idx + 1,
      platform: r.platform,
      eventName,
      deltaMs: firstTs !== undefined ? r.timestamp - firstTs : 0,
      method: r.method,
      endpoint,
      id,
      isPurchase,
      dedupId,
      gtm,
      consent,
      serverSide,
      gateway,
      ecom,
      p,
      cp,
      ctx: ctxParams,
      raw,
      layer1Modified: state.modified,
      foldSignature,
    };
  });

  // Pass 2: fold bursts of >= 3 consecutive identical non-purchase hits.
  const slots: Array<{ lead: LogicalAiEvent; run: LogicalAiEvent[] }> = [];
  if (scope === "single" || logical.length < AI_MIN_FOLD_RUN) {
    for (const ev of logical) slots.push({ lead: ev, run: [ev] });
  } else {
    const greedy: Array<{ lead: LogicalAiEvent; run: LogicalAiEvent[] }> = [];
    for (const ev of logical) {
      const last = greedy[greedy.length - 1];
      const prev = last?.run[last.run.length - 1];
      if (
        last &&
        prev &&
        last.run.length < AI_MAX_FOLD_RUN &&
        isCollapsibleAiPair(prev, ev)
      ) {
        last.run.push(ev);
      } else {
        greedy.push({ lead: ev, run: [ev] });
      }
    }
    for (const group of greedy) {
      if (group.run.length >= AI_MIN_FOLD_RUN) {
        slots.push(group);
      } else {
        for (const ev of group.run) slots.push({ lead: ev, run: [ev] });
      }
    }
  }

  // Pass 3: emit sparse rows and enforce Layer 2 whole-event size cap.
  const truncatedEvents: Array<{
    i: number;
    t: Platform;
    ev: string;
    reason: "value_cap" | "event_size_cap";
    originalSize?: number;
  }> = [];

  const rows = slots.map(({ lead, run }) => {
    const row: Record<string, unknown> = {
      i: lead.origIndex,
      t: lead.platform,
      ev: lead.eventName,
      dt: lead.deltaMs,
    };
    if (lead.method !== "GET") row.m = lead.method;
    row.ep = lead.endpoint;
    if (lead.id) row.id = lead.id;
    if (lead.isPurchase) row.pur = true;
    if (lead.dedupId) row.dedup = lead.dedupId;
    if (lead.gtm) {
      row.gtm = {
        via: lead.gtm.method,
        ...(lead.gtm.containerId ? { id: lead.gtm.containerId } : {}),
      };
    }
    if (lead.consent) {
      const sigs: Record<string, string> = {};
      for (const s of lead.consent.signals) sigs[s.key] = s.status;
      row.cm = {
        proto: lead.consent.protocol,
        state: lead.consent.overall,
        ...(lead.consent.cookielessPing ? { cookieless: true } : {}),
        ...(Object.keys(sigs).length > 0 ? { sigs } : {}),
      };
    }
    if (lead.serverSide) {
      row.ss = {
        kind: lead.serverSide.kind,
        badge: lead.serverSide.badge,
        host: lead.serverSide.host,
        ...(lead.serverSide.endpoint ? { endpoint: lead.serverSide.endpoint } : {}),
        ...(lead.serverSide.provider ? { provider: lead.serverSide.provider } : {}),
      };
    }
    if (lead.gateway) {
      row.gtg = {
        host: lead.gateway.host,
        pathPrefix: lead.gateway.pathPrefix,
      };
    }
    if (lead.ecom !== undefined) row.ecom = lead.ecom;
    if (lead.p) row.p = lead.p;
    if (lead.cp) row.cp = lead.cp;
    if (lead.ctx) row.ctx = lead.ctx;
    if (lead.raw) row.raw = lead.raw;

    if (run.length > 1) {
      const last = run[run.length - 1]!;
      const diff = collectVaryingKeys(run);
      row.rep = {
        n: run.length,
        lastDt: last.deltaMs,
        ...diff,
      };
    }

    const serialized = safeJsonStringify(row);
    if (serialized.length > AI_EVENT_CHAR_CAP) {
      delete row.p;
      delete row.cp;
      delete row.ctx;
      delete row.raw;
      row.p = {
        _trunc_event: true,
        originalSize: serialized.length,
      };
      truncatedEvents.push({
        i: lead.origIndex,
        t: lead.platform,
        ev: lead.eventName,
        reason: "event_size_cap",
        originalSize: serialized.length,
      });
    } else if (run.some((m) => m.layer1Modified)) {
      truncatedEvents.push({
        i: lead.origIndex,
        t: lead.platform,
        ev: lead.eventName,
        reason: "value_cap",
      });
    }

    return row;
  });

  const envelope = {
    _schema: "network-decoder-ai-v1",
    _meta: {
      generator: "Network Decoder",
      version: resolveVersion(ctx.version),
      exportedAt: now.toISOString(),
      firstEventAt:
        firstTs !== undefined ? new Date(firstTs).toISOString() : null,
      scope,
      count: sorted.length,
      ...(ctx.totalTabCount !== undefined && ctx.totalTabCount !== sorted.length
        ? { totalTabCount: ctx.totalTabCount }
        : {}),
      rows: rows.length,
      spanMs,
      limits: {
        str: AI_STRING_CAP,
        arr: AI_ARRAY_CAP,
        eventChars: AI_EVENT_CHAR_CAP,
      },
      ...(truncatedEvents.length > 0 ? { truncatedEvents } : {}),
      legend: {
        i: "1-based event index",
        t: "platform id (resolve display name and loaded scriptIds in `platforms`)",
        ev: "decoded event name",
        dt: "ms elapsed since _meta.firstEventAt",
        m: "HTTP method (omitted when GET)",
        ep: "receiving endpoint host + path",
        id: "account/entity ID (measurementId, pixelId, conversionId, or projectId)",
        pur: "true when classified as a completed purchase conversion",
        dedup: "client-side CAPI deduplication event_id",
        gtm: "sent via Google Tag Manager { via: 'stack'|'sdk'|'parameter', id?: 'GTM-...' }",
        cm: "Consent Mode / privacy signals { proto, state, cookieless?, sigs? }",
        ss: "server-side routing { kind, badge, host, endpoint?, provider? }",
        gtg: "first-party Google Tag Gateway { host, pathPrefix }",
        ecom: "normalized ecommerce payload (value, currency, transaction_id, items[])",
        p: "decoded standard parameters (bare keys; ecommerce duplicates omitted)",
        cp: "custom parameters",
        ctx: "context parameters",
        raw: "raw URL/query/body fallback (present only for unknown/undecoded requests)",
        rep: "folded burst of >=3 consecutive identical non-purchase hits { n, lastDt, vary?, varyLow? }",
      },
    },
    platforms,
    events: rows,
  };

  return {
    text: safeJsonStringify(envelope),
    truncatedCount: truncatedEvents.length,
  };
}

export function downloadFile(
  filename: string,
  content: string,
  mime = "application/json"
): void {
  const blob = new Blob([content], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
