// Google Tag Manager (GTM) origin detection.
//
// Determines whether a captured marketing request was triggered or sent from
// Google Tag Manager via two complementary signals:
//   1. In-page JS call stack inspection (`detectGtmFromCallStack`), including
//      tracking child SDK scripts injected by a GTM container (`gtmLoadedScripts`).
//   2. Deterministic URL & payload parameter signatures (`detectGtmFromRequestPayload`)
//      that survive even when a request is only observed via chrome.webRequest.
//
// Designed to have ZERO false positives on standalone `gtag.js` setups.

import type { GtmOriginInfo } from "../../core/types";
import { isPlainObject, parseQuery, tryJsonParse } from "../../core/url";
import type { MainWorldGtmInitiator } from "../messages";
import { detectGoogleTagGateway } from "./google-tag-gateway";
import { detectServerSide } from "./server-side";

const GTM_CONTAINER_ID_RE = /^GTM-[A-Z0-9]{4,}$/i;
const GTM_OR_GT_ID_RE = /^(?:GTM|GT)-[A-Z0-9]{4,}$/i;

export interface GtmContainerScriptMatch {
  isGtm: boolean;
  containerId?: string;
}

function collapseSlashes(pathname: string): string {
  return pathname.replace(/\/{2,}/g, "/");
}

function isGtmHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === "googletagmanager.com" || host.endsWith(".googletagmanager.com");
}

/**
 * Normalize a script URL into a stable lookup key for `gtmLoadedScripts`.
 * Shared Google Tag paths (`/gtag/js`, `/gtag/destination`) preserve their
 * `id=` tenant so a standalone `gtag.js?id=G-AAA` and a GTM-loaded
 * `gtag.js?id=G-BBB&cx=c` on the same page never collide.
 */
export function normalizeScriptLookupKey(rawUrl: string): string | undefined {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "http:" && u.protocol !== "https:") return undefined;
    const path = collapseSlashes(u.pathname);
    if (path.endsWith("/gtag/js") || path.endsWith("/gtag/destination")) {
      const id = (u.searchParams.get("id") ?? "").trim().toUpperCase();
      if (id) return `${u.origin.toLowerCase()}${path}?id=${id}`;
    }
    return `${u.origin.toLowerCase()}${path}`;
  } catch {
    return undefined;
  }
}

/**
 * Check whether a script URL is a Google Tag Manager container (`gtm.js`),
 * including first-party Google Tag Gateway and Server-Side GTM custom loaders.
 * Standalone `gtag/js?id=G-…` or `AW-…` loaders are deliberately excluded.
 */
export function matchGtmContainerScriptUrl(rawUrl: string): GtmContainerScriptMatch {
  if (!rawUrl) return { isGtm: false };
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { isGtm: false };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { isGtm: false };
  }

  const path = collapseSlashes(url.pathname);
  const rawId = (url.searchParams.get("id") ?? "").trim();

  // 1. Standard googletagmanager.com/gtm.js container
  if (isGtmHost(url.hostname)) {
    if (path === "/gtm.js") {
      return {
        isGtm: true,
        ...(GTM_OR_GT_ID_RE.test(rawId) ? { containerId: rawId.toUpperCase() } : {}),
      };
    }
    // gtag/js or gtag/destination with an explicit GTM- container ID
    if (
      (path === "/gtag/js" || path === "/gtag/destination") &&
      GTM_CONTAINER_ID_RE.test(rawId)
    ) {
      return { isGtm: true, containerId: rawId.toUpperCase() };
    }
    return { isGtm: false };
  }

  // 2. First-party Google Tag Gateway GTM loader (/<prefix>/gtm.js?id=GTM-...)
  const gtg = detectGoogleTagGateway(url);
  if (gtg && gtg.kind === "gtm_loader") {
    return {
      isGtm: true,
      ...(gtg.scriptId ? { containerId: gtg.scriptId.toUpperCase() } : {}),
    };
  }

  // 3. Server-Side GTM custom domain loader (/gtm.js?id=GTM-... or Stape custom /*.js?id=GTM-...)
  const ss = detectServerSide(url);
  if (ss && ss.platform === "gtm" && ss.isLoader) {
    if (!ss.scriptId || GTM_CONTAINER_ID_RE.test(ss.scriptId)) {
      return {
        isGtm: true,
        ...(ss.scriptId ? { containerId: ss.scriptId.toUpperCase() } : {}),
      };
    }
  }

  // 4. Reverse-proxied GTM web container carrying ?id=GTM-XXXX
  if (GTM_CONTAINER_ID_RE.test(rawId)) {
    return { isGtm: true, containerId: rawId.toUpperCase() };
  }

  return { isGtm: false };
}

/**
 * Extract ordered HTTP(S) script frame URLs from a JS `Error.stack` string.
 * Index 0 is the immediate caller; the last element is the deepest entry frame.
 */
export function parseStackUrls(stack: string | undefined): string[] {
  if (!stack) return [];
  const urls: string[] = [];
  const lines = stack.split("\n");

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line === "Error" || line.startsWith("Error:")) continue;

    // Match http(s)://... up to :line:col (or :line) at the end of a V8/SpiderMonkey frame
    const match = line.match(/(https?:\/\/[^\s()]+?)(?::\d+){1,2}\)?$/i);
    const candidate = match?.[1];
    if (!candidate) continue;
    if (urls[urls.length - 1] !== candidate) {
      urls.push(candidate);
    }
  }

  return urls;
}

/**
 * Determine whether a JS call stack originates from Google Tag Manager.
 * - Pass 1 (`method: "stack"`): `gtm.js` container script appears directly in the stack.
 * - Pass 2 (`method: "sdk"`): A script previously injected by `gtm.js` appears in the
 *   stack AND the outermost script frame is also GTM or that GTM-loaded SDK (preventing
 *   false attribution when unrelated site code calls e.g. `fbq()` directly).
 */
export function detectGtmFromCallStack(
  stack: string | undefined,
  gtmLoadedScripts?: ReadonlyMap<string, string>
): MainWorldGtmInitiator | undefined {
  const urls = parseStackUrls(stack);
  if (urls.length === 0) return undefined;

  for (const frameUrl of urls) {
    const hit = matchGtmContainerScriptUrl(frameUrl);
    if (hit.isGtm) {
      return {
        method: "stack",
        ...(hit.containerId ? { containerId: hit.containerId } : {}),
      };
    }
  }

  if (!gtmLoadedScripts || gtmLoadedScripts.size === 0) return undefined;

  let matchedContainerId: string | undefined;
  let foundSdkFrame = false;
  for (const frameUrl of urls) {
    const key = normalizeScriptLookupKey(frameUrl);
    if (key && gtmLoadedScripts.has(key)) {
      foundSdkFrame = true;
      const cid = gtmLoadedScripts.get(key);
      if (cid) {
        matchedContainerId = cid;
        break;
      }
    }
  }

  if (!foundSdkFrame) return undefined;

  // Verify the deepest external caller frame is also GTM or a GTM-loaded SDK,
  // not an unrelated first-party bundle invoking the SDK directly.
  const deepestUrl = urls[urls.length - 1]!;
  const deepestKey = normalizeScriptLookupKey(deepestUrl);
  const deepestIsGtmSdk = Boolean(deepestKey && gtmLoadedScripts.has(deepestKey));
  if (!deepestIsGtmSdk && !matchGtmContainerScriptUrl(deepestUrl).isGtm) {
    return undefined;
  }

  return {
    method: "sdk",
    ...(matchedContainerId ? { containerId: matchedContainerId } : {}),
  };
}

function firstString(val: string | string[] | undefined): string {
  if (val === undefined) return "";
  return Array.isArray(val) ? (val[0] ?? "") : val;
}

/**
 * Check whether a Google `gtm=` compiler hash belongs to a GTM container
 * rather than standalone `gtag.js`:
 * - `45He...`: modern GTM web container (`H` = GTM web container, `j` = gtag.js)
 * - `45je...(z8|zb)<digits>`: child Google Tag (`gtag.js`) loaded by a parent GTM container
 * - `2wg...`: legacy GTM web container (`2oe...` was standalone gtag.js)
 */
export function isGtmCompilerHash(hash: string): boolean {
  if (!hash) return false;
  if (/^45He[A-Za-z0-9_-]+/.test(hash)) return true;
  if (/^45je[A-Za-z0-9_-]*?(?:z8|zb)\d{6,}/.test(hash)) return true;
  if (/^2wg[a-z0-9]+$/i.test(hash)) return true;
  return false;
}

const META_GTM_AGENT_RE =
  /\b(?:tmgoogletagmanager|pltmgoogletagmanager|exgtm)\b|(?:^|[-_])gtm(?:[-_]|$)/i;

const GTM_PARTNER_RE =
  /^(?:GoogleTagManager|google[_-]?tag[_-]?manager|gtm)$/i;

function extractBodyParams(
  bodyText: string | undefined
): { form: Record<string, string | string[]>; json?: Record<string, unknown> } {
  if (!bodyText || typeof bodyText !== "string") return { form: {} };
  const trimmed = bodyText.trim();
  if (!trimmed) return { form: {} };

  if (trimmed.startsWith("{")) {
    const parsed = tryJsonParse(trimmed);
    if (isPlainObject(parsed)) return { form: {}, json: parsed };
    return { form: {} };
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

/**
 * Inspect URL, query parameters, and request body for deterministic GTM
 * protocol signatures across Google, Meta, TikTok, Pinterest, Snapchat, Reddit, and Bing.
 */
export function detectGtmFromRequestPayload(
  rawUrl: string,
  queryParams?: Record<string, string | string[]>,
  bodyText?: string
): GtmOriginInfo | undefined {
  let url: URL | undefined;
  try {
    url = new URL(rawUrl);
  } catch {
    return undefined;
  }

  const q = queryParams ?? parseQuery(rawUrl);
  const { form, json } = extractBodyParams(bodyText);
  const param = (key: string): string => firstString(q[key]) || firstString(form[key]);

  const host = url.hostname.toLowerCase();
  const path = collapseSlashes(url.pathname);

  // 1. Do not flag GTM's own container loader (/gtm.js or /ns.html) here.
  if (path.endsWith("/gtm.js") || path.endsWith("/ns.html")) {
    return undefined;
  }

  // 2. Google `gtm=` compiler hash on GA4, Google Ads, DoubleClick, UA, sGTM, or GTG
  const gtmHash = param("gtm");
  if (gtmHash && isGtmCompilerHash(gtmHash)) {
    return { method: "parameter" };
  }

  // 3. Child Google Tag loader (/gtag/js or /gtag/destination) loaded by GTM (`cx=c`)
  if (
    (path.endsWith("/gtag/js") || path.endsWith("/gtag/destination")) &&
    param("cx") === "c"
  ) {
    return { method: "parameter" };
  }

  // 4. Meta Pixel / CAPI `a` (agent) parameter
  if (
    host === "facebook.com" ||
    host.endsWith(".facebook.com") ||
    host === "facebook.net" ||
    host.endsWith(".facebook.net") ||
    path === "/tr" ||
    path === "/tr/"
  ) {
    const agent =
      param("a") ||
      (typeof json?.agent === "string" ? json.agent : "");
    if (agent && META_GTM_AGENT_RE.test(agent)) {
      return { method: "parameter" };
    }
  }

  // 5. TikTok `partner_name` in query or JSON body
  const partnerFromJson =
    (typeof json?.partner_name === "string" && json.partner_name) ||
    (isPlainObject(json?.context) && typeof json.context.partner_name === "string"
      ? json.context.partner_name
      : "") ||
    (isPlainObject(json?.properties) && typeof json.properties.partner_name === "string"
      ? json.properties.partner_name
      : "");
  const partnerName = param("partner_name") || partnerFromJson;
  if (partnerName && GTM_PARTNER_RE.test(partnerName.trim())) {
    return { method: "parameter" };
  }

  // 6. Pinterest (`np=gtm`), Snapchat (`pl=gtm`), Reddit (`integration=gtm`), Bing (`tm=gtm`)
  if (
    (host.endsWith("pinterest.com") || host.endsWith("pinimg.com")) &&
    GTM_PARTNER_RE.test(param("np").trim())
  ) {
    return { method: "parameter" };
  }
  if (host.endsWith("snapchat.com") && GTM_PARTNER_RE.test(param("pl").trim())) {
    return { method: "parameter" };
  }
  if (
    (host.endsWith("reddit.com") || host.endsWith("redditmedia.com")) &&
    GTM_PARTNER_RE.test(param("integration").trim())
  ) {
    return { method: "parameter" };
  }
  if (
    (host.endsWith("bing.com") || host.endsWith("bing.net") || host.endsWith("msn.com")) &&
    GTM_PARTNER_RE.test(param("tm").trim())
  ) {
    return { method: "parameter" };
  }

  return undefined;
}
