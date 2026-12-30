// Consent Mode & privacy signal detection across marketing platforms.
//
// Decodes per-request network signals:
//   - Google Consent Mode v1 & v2 (`gcs`, `gcd`, `dma`, `dma_cps`, `npa`)
//   - Microsoft Advertising UET Consent Mode (`asc=G|D`)
//   - Meta Limited Data Use (`dpo=LDU`, `dpoco`, `dpost`, `data_processing_options`)
//   - IAB Privacy Frameworks (`gdpr`, `gdpr_consent` TCF v2, `us_privacy` CCPA, `gpp` / `gpp_sid`)
//
// And merges strictly vendor-scoped in-page consent commands (`gtag('consent', ...)`,
// `uetq.push('consent', ...)`, `clarity('consentv2' | 'consent', ...)`) without
// ever attributing one vendor's consent API to unrelated platforms.

import type {
  ConsentInfo,
  ConsentOverallState,
  ConsentRawInfo,
  ConsentSignalEntry,
  ConsentSignalStatus,
  Platform,
} from "../../core/types";
import { isPlainObject, parseQuery, tryJsonParse } from "../../core/url";
import type { MainWorldConsentSignal, MainWorldPageConsent } from "../messages";

export const CONSENT_SIGNAL_LABELS: Record<string, string> = {
  ad_storage: "Ad Storage",
  analytics_storage: "Analytics Storage",
  ad_user_data: "Ad User Data",
  ad_personalization: "Ad Personalization",
  functionality_storage: "Functionality Storage",
  personalization_storage: "Personalization Storage",
  security_storage: "Security Storage",
  ldu: "Limited Data Use",
  us_privacy: "US Privacy (Do Not Sell)",
};

const GCD_SIGNAL_ORDER = [
  "ad_storage",
  "analytics_storage",
  "ad_user_data",
  "ad_personalization",
] as const;

const CANONICAL_SIGNAL_ORDER = [
  "ad_storage",
  "analytics_storage",
  "ad_user_data",
  "ad_personalization",
  "functionality_storage",
  "personalization_storage",
  "security_storage",
];

interface GcdDecodedLetter {
  status: ConsentSignalStatus;
  origin?: "default" | "updated";
  detail: string;
}

const GCD_LETTER_MAP: Record<string, GcdDecodedLetter> = {
  l: { status: "not_set", detail: "Not set" },
  p: { status: "denied", origin: "default", detail: "Denied by default" },
  q: { status: "denied", origin: "updated", detail: "Denied (default & update)" },
  m: { status: "denied", origin: "updated", detail: "Denied on update" },
  u: { status: "denied", origin: "updated", detail: "Denied on update (was granted)" },
  t: { status: "granted", origin: "default", detail: "Granted by default" },
  r: { status: "granted", origin: "updated", detail: "Granted on update (was denied)" },
  n: { status: "granted", origin: "updated", detail: "Granted on update" },
  v: { status: "granted", origin: "updated", detail: "Granted (default & update)" },
};

/** Parse Google Consent Status (`gcs=G1XY`, e.g. `G111`, `G100`, `G101`, `G1-1`). */
export function parseGcs(
  gcs: string | undefined
): Partial<Record<"ad_storage" | "analytics_storage", ConsentSignalStatus>> | null {
  if (!gcs || typeof gcs !== "string") return null;
  const match = gcs.trim().match(/^G1([01-])([01-])$/);
  if (!match) return null;
  const decodeDigit = (d: string): ConsentSignalStatus =>
    d === "1" ? "granted" : d === "0" ? "denied" : "not_set";
  return {
    ad_storage: decodeDigit(match[1]!),
    analytics_storage: decodeDigit(match[2]!),
  };
}

/** Parse Google Consent Default/State v2 (`gcd`, e.g. `13p3r3p3p5` or `13l3l3l2l1l1`). */
export function parseGcd(
  gcd: string | undefined
): Record<string, GcdDecodedLetter> | null {
  if (!gcd || typeof gcd !== "string") return null;
  const trimmed = gcd.trim();
  if (!/^\d{2}[A-Za-z0-9_-]+$/.test(trimmed)) return null;
  const letters = trimmed.match(/[a-z]/g);
  if (!letters || letters.length === 0) return null;

  const out: Record<string, GcdDecodedLetter> = {};
  for (let i = 0; i < GCD_SIGNAL_ORDER.length && i < letters.length; i += 1) {
    const letter = letters[i]!;
    const decoded = GCD_LETTER_MAP[letter];
    if (decoded) {
      out[GCD_SIGNAL_ORDER[i]!] = decoded;
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** Parse IAB US Privacy 4-character string (e.g. `1YNN`, `1NNN`, `1---`). */
export function parseUsPrivacy(
  usPrivacy: string | undefined
): { valid: boolean; optedOut?: boolean; detail?: string } {
  if (!usPrivacy || typeof usPrivacy !== "string") return { valid: false };
  const trimmed = usPrivacy.trim().toUpperCase();
  if (!/^1[YN-][YN-][YN-]$/.test(trimmed)) return { valid: false };
  const optOutChar = trimmed[2];
  if (optOutChar === "Y") {
    return {
      valid: true,
      optedOut: true,
      detail: `Opted out of sale/sharing (${trimmed})`,
    };
  }
  if (optOutChar === "N") {
    return {
      valid: true,
      optedOut: false,
      detail: `Sale/sharing allowed (${trimmed})`,
    };
  }
  return { valid: true, detail: `Not applicable (${trimmed})` };
}

export function computeOverallConsentState(
  signals: readonly ConsentSignalEntry[],
  raw?: ConsentRawInfo
): ConsentOverallState {
  const active = signals.filter((s) => s.status === "granted" || s.status === "denied");
  if (active.length > 0) {
    const hasGranted = active.some((s) => s.status === "granted");
    const hasDenied = active.some((s) => s.status === "denied");
    if (hasGranted && hasDenied) return "partial";
    return hasGranted ? "granted" : "denied";
  }
  if (raw?.ldu) return "denied";
  return "configured";
}

function firstString(val: string | string[] | undefined): string {
  if (val === undefined) return "";
  return Array.isArray(val) ? (val[0] ?? "") : val;
}

const LOADER_EVENT_RE =
  /^(?:sdk load|container load|tag load|destination load|noscript frame|service worker|debug)$/i;

function isGoogleConsentPlatform(platform: Platform): boolean {
  return (
    platform === "ga4" ||
    platform === "google_ads" ||
    platform === "universal_analytics"
  );
}

function extractBodyData(
  bodyText: string | undefined
): { form: Record<string, string | string[]>; json?: Record<string, unknown> } {
  if (!bodyText || typeof bodyText !== "string") return { form: {} };
  const trimmed = bodyText.trim();
  if (!trimmed) return { form: {} };
  if (trimmed.startsWith("{")) {
    const parsed = tryJsonParse(trimmed);
    return isPlainObject(parsed) ? { form: {}, json: parsed } : { form: {} };
  }
  const firstLine = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.includes("="));
  if (firstLine && /^[A-Za-z0-9_.\-%[\]]+=/.test(firstLine)) {
    return { form: parseQuery(`?${firstLine}`) };
  }
  return { form: {} };
}

function formatLduDetail(country: string, state: string): string {
  if (country === "1" && state === "1000") return "Restricted (US · California)";
  if (country === "0" && state === "0") return "Restricted (auto-geolocation)";
  if (country || state) return `Restricted (country=${country || "?"}, state=${state || "?"})`;
  return "Restricted data processing";
}

/**
 * Decode Consent Mode and privacy framework signals carried directly on a
 * network request's URL query string or request body.
 */
export function detectConsentFromRequest(
  platform: Platform,
  rawUrl: string,
  queryParams?: Record<string, string | string[]>,
  bodyText?: string,
  eventName?: string
): ConsentInfo | undefined {
  const q = queryParams ?? parseQuery(rawUrl);
  const { form, json } = extractBodyData(bodyText);
  const param = (key: string): string => firstString(q[key]) || firstString(form[key]);

  const raw: ConsentRawInfo = {};

  // Shared regulatory / framework flags
  const gdprRaw = param("gdpr");
  if (gdprRaw === "0" || gdprRaw === "1") raw.gdpr = gdprRaw === "1";

  const gdprConsent = param("gdpr_consent");
  if (gdprConsent) raw.gdprConsent = gdprConsent;

  const usPrivacyRaw = param("us_privacy");
  const usPrivacy = parseUsPrivacy(usPrivacyRaw);
  if (usPrivacy.valid) raw.usPrivacy = usPrivacyRaw.trim().toUpperCase();

  const gpp = param("gpp");
  if (gpp) raw.gpp = gpp;
  const gppSid = param("gpp_sid");
  if (gppSid) raw.gppSid = gppSid;

  // 1. Google Consent Mode (gcs, gcd, dma, dma_cps, npa)
  const gcsRaw = param("gcs");
  const gcdRaw = param("gcd");
  const gcs = parseGcs(gcsRaw);
  const gcd = parseGcd(gcdRaw);
  const dmaRaw = param("dma");
  const dmaCps = param("dma_cps");
  const npaRaw = param("npa");

  if (gcs) raw.gcs = gcsRaw.trim();
  if (gcd) raw.gcd = gcdRaw.trim();
  if (dmaRaw === "1" || dmaRaw === "0") raw.dma = dmaRaw === "1";
  if (dmaCps) raw.dmaCps = dmaCps;
  if (npaRaw === "1" || npaRaw === "true") raw.npa = true;

  if (gcs || gcd || raw.dma !== undefined || raw.dmaCps) {
    const signals: ConsentSignalEntry[] = [];
    for (const key of GCD_SIGNAL_ORDER) {
      const fromGcd = gcd?.[key];
      const fromGcs =
        key === "ad_storage" || key === "analytics_storage" ? gcs?.[key] : undefined;
      if (!fromGcd && !fromGcs) continue;

      const status: ConsentSignalStatus =
        fromGcs && fromGcs !== "not_set"
          ? fromGcs
          : (fromGcd?.status ?? fromGcs ?? "not_set");
      const keepGcdDetail = !fromGcs || !fromGcd || fromGcd.status === status;

      signals.push({
        key,
        label: CONSENT_SIGNAL_LABELS[key] ?? key,
        status,
        ...(keepGcdDetail && fromGcd?.origin ? { origin: fromGcd.origin } : {}),
        ...(keepGcdDetail && fromGcd?.detail ? { detail: fromGcd.detail } : {}),
      });
    }

    const protocol =
      gcd || raw.dma !== undefined || raw.dmaCps
        ? "Google Consent Mode v2"
        : "Google Consent Mode";

    const isLoader = LOADER_EVENT_RE.test(eventName ?? "");
    const storageDenied = signals.some(
      (s) =>
        (s.key === "ad_storage" || s.key === "analytics_storage") &&
        s.status === "denied"
    );
    const cookielessPing =
      !isLoader && isGoogleConsentPlatform(platform) && storageDenied;

    return {
      protocol,
      overall: computeOverallConsentState(signals, raw),
      signals,
      ...(cookielessPing ? { cookielessPing: true } : {}),
      ...(Object.keys(raw).length > 0 ? { raw } : {}),
    };
  }

  // 2. Microsoft UET Consent Mode (`asc=G` | `asc=D`)
  const ascRaw = param("asc").trim().toUpperCase();
  if (platform === "bing" && (ascRaw === "G" || ascRaw === "D")) {
    raw.asc = ascRaw;
    const status: ConsentSignalStatus = ascRaw === "G" ? "granted" : "denied";
    const signals: ConsentSignalEntry[] = [
      {
        key: "ad_storage",
        label: CONSENT_SIGNAL_LABELS.ad_storage!,
        status,
        detail: ascRaw === "G" ? "Granted (asc=G)" : "Denied (asc=D)",
      },
    ];
    return {
      protocol: "Microsoft UET Consent Mode",
      overall: status,
      signals,
      raw,
    };
  }

  // 3. Meta Limited Data Use (`dpo=LDU` on pixel or `data_processing_options: ["LDU"]` on CAPI)
  if (platform === "meta") {
    const dpo = param("dpo").toUpperCase();
    const capiEvents = Array.isArray(json?.data) ? json.data : [];
    const firstCapiEvent = capiEvents.find(isPlainObject);
    const capiDpo = Array.isArray(firstCapiEvent?.data_processing_options)
      ? firstCapiEvent.data_processing_options
      : Array.isArray(json?.data_processing_options)
        ? json.data_processing_options
        : [];
    const hasLdu =
      dpo.includes("LDU") ||
      capiDpo.some((v) => typeof v === "string" && v.toUpperCase() === "LDU");

    if (hasLdu) {
      raw.ldu = true;
      const country =
        param("dpoco") ||
        (firstCapiEvent?.data_processing_options_country != null
          ? String(firstCapiEvent.data_processing_options_country)
          : "");
      const state =
        param("dpost") ||
        (firstCapiEvent?.data_processing_options_state != null
          ? String(firstCapiEvent.data_processing_options_state)
          : "");
      const signals: ConsentSignalEntry[] = [
        {
          key: "ldu",
          label: CONSENT_SIGNAL_LABELS.ldu!,
          status: "denied",
          detail: formatLduDetail(country, state),
        },
      ];
      return {
        protocol: "Meta Limited Data Use",
        overall: "denied",
        signals,
        raw,
      };
    }
  }

  // 4. Standalone IAB Privacy / NPA signals (TCF v2, US Privacy, GPP, NPA)
  if (
    raw.gdprConsent ||
    raw.usPrivacy ||
    raw.gpp ||
    (raw.npa && isGoogleConsentPlatform(platform))
  ) {
    const signals: ConsentSignalEntry[] = [];
    if (usPrivacy.valid && raw.usPrivacy) {
      signals.push({
        key: "us_privacy",
        label: CONSENT_SIGNAL_LABELS.us_privacy!,
        status:
          usPrivacy.optedOut === true
            ? "denied"
            : usPrivacy.optedOut === false
              ? "granted"
              : "not_set",
        detail: usPrivacy.detail,
      });
    }
    if (raw.npa && signals.length === 0) {
      signals.push({
        key: "ad_personalization",
        label: CONSENT_SIGNAL_LABELS.ad_personalization!,
        status: "denied",
        detail: "Non-personalized ads (npa=1)",
      });
    }
    const protocol = raw.gdprConsent
      ? "IAB TCF v2"
      : raw.gpp
        ? "IAB GPP"
        : raw.usPrivacy
          ? "IAB US Privacy"
          : "Google Ad Personalization";

    return {
      protocol,
      overall: computeOverallConsentState(signals, raw),
      signals,
      raw,
    };
  }

  return undefined;
}

function entriesFromVendorMap(
  map: Record<string, MainWorldConsentSignal>
): ConsentSignalEntry[] {
  const keys = [
    ...CANONICAL_SIGNAL_ORDER.filter((k) => k in map),
    ...Object.keys(map).filter((k) => !CANONICAL_SIGNAL_ORDER.includes(k)),
  ];
  return keys.map((key) => {
    const entry = map[key]!;
    const statusLabel = entry.status === "granted" ? "Granted" : "Denied";
    const detail =
      entry.origin === "default"
        ? `${statusLabel} by default`
        : `${statusLabel} on update`;
    return {
      key,
      label: CONSENT_SIGNAL_LABELS[key] ?? key,
      status: entry.status,
      origin: entry.origin,
      detail,
    };
  });
}

/**
 * Merge vendor-scoped in-page consent state (`gtag`, `uetq`, `clarity`) with
 * network-decoded `ConsentInfo`. Never crosses vendor boundaries.
 */
export function mergePageConsent(
  platform: Platform,
  eventName: string | undefined,
  networkConsent: ConsentInfo | undefined,
  pageConsent: MainWorldPageConsent | undefined
): ConsentInfo | undefined {
  if (!pageConsent) return networkConsent;
  const isLoader = LOADER_EVENT_RE.test(eventName ?? "");

  // 1. Microsoft Clarity (`clarity('consentv2', ...)` / `clarity('consent', ...)`)
  if (platform === "clarity" && pageConsent.clarity && !isLoader) {
    const signals = entriesFromVendorMap(pageConsent.clarity);
    if (signals.length === 0) return networkConsent;
    return {
      protocol: "Clarity Consent v2",
      overall: computeOverallConsentState(signals, networkConsent?.raw),
      signals,
      ...(networkConsent?.raw ? { raw: networkConsent.raw } : {}),
    };
  }

  // 2. Microsoft UET (`uetq.push('consent', ...)`) — only fills when `asc` wasn't on URL
  if (platform === "bing" && !networkConsent && pageConsent.bing && !isLoader) {
    const signals = entriesFromVendorMap(pageConsent.bing);
    if (signals.length === 0) return undefined;
    return {
      protocol: "Microsoft UET Consent Mode",
      overall: computeOverallConsentState(signals),
      signals,
    };
  }

  // 3. Google tags (`gtag('consent', ...)`) — supplements extra signals without overriding gcs/gcd
  if (isGoogleConsentPlatform(platform) && pageConsent.google && !isLoader) {
    const pageSignals = entriesFromVendorMap(pageConsent.google);
    if (pageSignals.length === 0) return networkConsent;

    if (!networkConsent) {
      const storageDenied = pageSignals.some(
        (s) =>
          (s.key === "ad_storage" || s.key === "analytics_storage") &&
          s.status === "denied"
      );
      return {
        protocol: "Google Consent Mode v2",
        overall: computeOverallConsentState(pageSignals),
        signals: pageSignals,
        ...(storageDenied ? { cookielessPing: true } : {}),
      };
    }

    // Supplement network consent with extra signals (functionality_storage, etc.)
    // or fill signals that were `not_set` in gcd.
    const merged = networkConsent.signals.map((existing) => {
      if (existing.status !== "not_set") return existing;
      const fromPage = pageSignals.find((p) => p.key === existing.key);
      return fromPage ?? existing;
    });
    const existingKeys = new Set(merged.map((s) => s.key));
    for (const extra of pageSignals) {
      if (!existingKeys.has(extra.key)) merged.push(extra);
    }

    const storageDenied = merged.some(
      (s) =>
        (s.key === "ad_storage" || s.key === "analytics_storage") &&
        s.status === "denied"
    );

    return {
      ...networkConsent,
      overall: computeOverallConsentState(merged, networkConsent.raw),
      signals: merged,
      ...(storageDenied ? { cookielessPing: true } : {}),
    };
  }

  return networkConsent;
}
