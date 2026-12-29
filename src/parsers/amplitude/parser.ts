import type { DecodedEvent, EcommerceData, Parameter, RawRequest } from "../../core/types";
import { isPlainObject, toNumber, tryJsonParse } from "../../core/url";
import {
  detectServerSide,
  toServerSideInfo,
} from "../../shared/detection/server-side";
import type { MarketingParser } from "../types";
import { makeParam } from "../types";

const AMPLITUDE_API_HOSTS = new Set([
  "api.amplitude.com",
  "api2.amplitude.com",
  "api.eu.amplitude.com",
  "analytics.amplitude.com",
]);

function isAmplitudeCdnHost(host: string): boolean {
  return host === "cdn.amplitude.com" || host.endsWith(".cdn.amplitude.com");
}

export const AmplitudeParser: MarketingParser = {
  id: "amplitude",
  platform: "amplitude",

  canParse: (req: RawRequest): boolean => {
    try {
      const url = new URL(req.url);
      const host = url.hostname.toLowerCase();
      if (AMPLITUDE_API_HOSTS.has(host) || isAmplitudeCdnHost(host)) return true;
      return detectServerSide(url, req.bodyText)?.platform === "amplitude";
    } catch {
      return false;
    }
  },

  parse: (req: RawRequest): DecodedEvent => {
    const url = new URL(req.url);
    const host = url.hostname.toLowerCase();

    if (isAmplitudeCdnHost(host)) {
      const scriptKey = url.pathname.match(/\/script\/([a-z0-9]{16,})(?:\.[^/]+)?\.js$/i)?.[1];
      const version = url.pathname.match(/amplitude-([\d.]+)(?:-[a-z0-9.]+)?\.js$/i)?.[1];
      const standard: Parameter[] = [];
      const context: Parameter[] = [];
      if (scriptKey) {
        standard.push(makeParam("amplitude", "api_key", scriptKey, "standard", "id"));
      }
      if (version) {
        context.push(makeParam("amplitude", "version", version, "context"));
      }
      url.searchParams.forEach((value, key) => {
        context.push(makeParam("amplitude", key, value, "context"));
      });
      return {
        eventName: "SDK Load",
        platform: "amplitude",
        standardParameters: standard,
        customParameters: [],
        contextParameters: context,
        meta: {
          ...(scriptKey ? { apiKey: scriptKey, projectId: scriptKey } : {}),
          ...(version ? { version } : {}),
          protocol: "Amplitude SDK",
        },
      };
    }
    const parsedBody =
      typeof req.body === "string"
        ? tryJsonParse(req.body)
        : req.body ?? (typeof req.bodyText === "string" ? tryJsonParse(req.bodyText) : undefined);

    let apiKey =
      url.searchParams.get("api_key") ||
      url.searchParams.get("apikey") ||
      "";
    if (!apiKey && isPlainObject(parsedBody)) {
      if (typeof parsedBody.api_key === "string") apiKey = parsedBody.api_key;
      else if (typeof parsedBody.apikey === "string") apiKey = parsedBody.apikey;
    }

    let events: any[] = [];

    // 1. JSON body with events array and api_key
    if (parsedBody !== undefined) {
      if (Array.isArray(parsedBody)) {
        events = parsedBody;
      } else if (isPlainObject(parsedBody)) {
        if (Array.isArray(parsedBody.events)) {
          events = parsedBody.events;
        } else if (parsedBody.e && typeof parsedBody.e === "string") {
          const inner = tryJsonParse(parsedBody.e);
          if (Array.isArray(inner)) events = inner;
        } else if (parsedBody.events && typeof parsedBody.events === "string") {
          const inner = tryJsonParse(parsedBody.events);
          if (Array.isArray(inner)) events = inner;
        }
      }
    }

    // 2. URL-encoded form data with e/events param
    if (events.length === 0 && req.body && typeof req.body === "string") {
      const params = new URLSearchParams(req.body);
      const eParam = params.get("e") || params.get("events");
      if (eParam) {
        const inner = tryJsonParse(eParam);
        if (Array.isArray(inner)) events = inner;
      }
    }

    // 3. URL query params with e/events param
    if (events.length === 0) {
      const eParam = url.searchParams.get("e") || url.searchParams.get("events");
      if (eParam) {
        const inner = tryJsonParse(eParam);
        if (Array.isArray(inner)) events = inner;
      }
    }

    const event = events.length > 0 ? events[0] : {};
    const eventProps = isPlainObject(event.event_properties) ? event.event_properties : {};
    const userProps = isPlainObject(event.user_properties) ? event.user_properties : {};

    const standard: Parameter[] = [];
    const custom: Parameter[] = [];
    const context: Parameter[] = [];

    standard.push(makeParam("amplitude", "event_type", event.event_type ?? "Unknown", "standard"));
    if (event.user_id !== undefined) {
      context.push(makeParam("amplitude", "user_id", event.user_id, "context", "id"));
    }
    if (event.device_id !== undefined) {
      context.push(makeParam("amplitude", "device_id", event.device_id, "context", "id"));
    }
    if (event.session_id !== undefined) {
      context.push(makeParam("amplitude", "session_id", event.session_id, "context", "id"));
    }
    const ts = event.timestamp ?? event.time;
    if (ts !== undefined) {
      context.push(makeParam("amplitude", "timestamp", ts, "context", "timestamp"));
    }

    for (const [key, value] of Object.entries(eventProps)) {
      custom.push(makeParam("amplitude", key, value, "custom"));
    }

    const contextKeys = [
      "os_name", "os_version", "device_brand", "device_model",
      "country", "region", "city", "language",
      "platform", "version_name", "library",
    ];

    for (const key of contextKeys) {
      if (key in userProps) {
        context.push(makeParam("amplitude", key, userProps[key], "context"));
      }
      if (key in event) {
        context.push(makeParam("amplitude", key, event[key], "context"));
      }
    }

    const resolvedName = String(event.event_type ?? "Unknown");
    const isPurchase = /^(purchase|order completed|\$purchase|complete purchase)$/i.test(
      resolvedName
    );
    const revValue =
      toNumber(event.revenue ?? eventProps.revenue ?? eventProps.$revenue ?? eventProps.value ?? eventProps.total) ??
      (toNumber(event.price ?? eventProps.price) !== undefined
        ? (toNumber(event.price ?? eventProps.price) ?? 0) *
          (toNumber(event.quantity ?? eventProps.quantity) ?? 1)
        : undefined);
    const revCurrency =
      typeof (eventProps.currency ?? event.currency) === "string"
        ? String(eventProps.currency ?? event.currency).toUpperCase()
        : undefined;
    const revTxId =
      eventProps.transaction_id ?? eventProps.order_id ?? event.insert_id;
    const ecommerce: EcommerceData | undefined =
      isPurchase || revValue !== undefined
        ? {
            items: [],
            value: revValue,
            currency: revCurrency,
            transaction_id:
              typeof revTxId === "string" && isPurchase ? revTxId : undefined,
            ...(isPurchase ? { isPurchase: true } : {}),
          }
        : undefined;

    const ss = detectServerSide(url, req.bodyText);

    return {
      eventName: resolvedName,
      platform: "amplitude",
      standardParameters: standard,
      customParameters: custom,
      contextParameters: context,
      ecommerce,
      ...(ss ? { serverSide: toServerSideInfo(ss) } : {}),
      meta: {
        apiKey,
        projectId: apiKey,
        protocol: ss ? "Amplitude First-Party Proxy" : "Amplitude",
      },
    };
  },
};
