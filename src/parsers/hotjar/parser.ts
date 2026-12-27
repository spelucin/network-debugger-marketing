import type { DecodedEvent, Parameter, RawRequest } from "../../core/types";
import { isPlainObject, tryJsonParse } from "../../core/url";
import { makeParam, type MarketingParser } from "../types";

function safeUrl(url: string): URL | undefined {
  try {
    return new URL(url);
  } catch {
    return undefined;
  }
}

function hostMatches(host: string, suffix: string): boolean {
  return host === suffix || host.endsWith(`.${suffix}`);
}

function stringValue(raw: string | string[] | undefined): string {
  if (raw === undefined) return "";
  return Array.isArray(raw) ? (raw[0] ?? "") : raw;
}

export const HotjarParser: MarketingParser = {
  id: "hotjar",
  platform: "hotjar",

  canParse(request: RawRequest): boolean {
    const url = safeUrl(request.url);
    if (!url) return false;
    return hostMatches(url.hostname.toLowerCase(), "hotjar.com");
  },

  parse(request: RawRequest): DecodedEvent {
    const url = safeUrl(request.url);
    const host = url?.hostname.toLowerCase() ?? "";
    const path = url?.pathname ?? "";
    const q = request.queryParams;

    const siteFromPath =
      path.match(/\/sites\/(\d+)/)?.[1] ??
      path.match(/\/s\/(\d+)\.json/)?.[1] ??
      path.match(/hotjar-(\d+)\.js/)?.[1];
    const siteId =
      siteFromPath ||
      stringValue(q.site_id) ||
      stringValue(q.hjid) ||
      undefined;

    if (host === "script.hotjar.com" || host === "static.hotjar.com") {
      const context: Parameter[] = [];
      for (const [k, rawVal] of Object.entries(q)) {
        const vals = Array.isArray(rawVal) ? rawVal : [rawVal];
        for (const v of vals) context.push(makeParam("hotjar", k, v, "context"));
      }
      return {
        platform: "hotjar",
        eventName: "SDK Load",
        standardParameters: [],
        customParameters: [],
        contextParameters: context,
        meta: {
          projectId: siteId,
          protocol: "Hotjar Script",
        },
      };
    }

    if (host === "vars.hotjar.com") {
      return {
        platform: "hotjar",
        eventName: "box_frame",
        standardParameters: [],
        customParameters: [],
        contextParameters: [],
        meta: {
          projectId: siteId,
          protocol: "Hotjar Storage Frame",
        },
      };
    }

    const rawBody = isPlainObject(request.body)
      ? request.body
      : typeof request.bodyText === "string"
        ? (tryJsonParse(request.bodyText) as Record<string, unknown> | undefined)
        : undefined;
    const body = isPlainObject(rawBody) ? rawBody : {};

    let eventName = "track";
    if (path.endsWith(".json") || path.includes("/settings")) {
      eventName = "config";
    } else if (path.includes("visit-data")) {
      eventName = "visit_data";
    } else if (path.includes("identify") || isPlainObject(body.user_attributes)) {
      eventName = "identify";
    } else if (Array.isArray(body.events) && isPlainObject(body.events[0])) {
      const firstEv = body.events[0];
      eventName =
        (typeof firstEv.event_name === "string" && firstEv.event_name) ||
        (typeof firstEv.name === "string" && firstEv.name) ||
        "event";
    } else if (typeof body.event_name === "string" && body.event_name) {
      eventName = body.event_name;
    }

    const standard: Parameter[] = [];
    const custom: Parameter[] = [];
    const context: Parameter[] = [];

    if (isPlainObject(body.user_attributes)) {
      for (const [k, v] of Object.entries(body.user_attributes)) {
        custom.push(makeParam("hotjar", k, v, "custom"));
      }
    }
    for (const [k, v] of Object.entries(body)) {
      if (k === "user_attributes") continue;
      if (k === "event_name" || k === "events") {
        standard.push(makeParam("hotjar", k, v, "standard"));
      } else {
        context.push(makeParam("hotjar", k, v, "context"));
      }
    }
    for (const [k, rawVal] of Object.entries(q)) {
      const vals = Array.isArray(rawVal) ? rawVal : [rawVal];
      for (const v of vals) context.push(makeParam("hotjar", k, v, "context"));
    }

    return {
      platform: "hotjar",
      eventName,
      standardParameters: standard,
      customParameters: custom,
      contextParameters: context,
      meta: {
        projectId:
          siteId ??
          (body.site_id != null ? String(body.site_id) : undefined),
        protocol: "Hotjar Insights",
      },
    };
  },
};
