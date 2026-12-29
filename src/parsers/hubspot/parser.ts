import type { DecodedEvent, Parameter, RawRequest } from "../../core/types";
import { makeParam, type MarketingParser } from "../types";

const HUBSPOT_LOADER_HOSTS = new Set([
  "js.hs-scripts.com",
  "js.hs-analytics.net",
  "js.hsadspixel.net",
  "js.hsforms.net",
]);

export const HubSpotParser: MarketingParser = {
  id: "hubspot",
  platform: "hubspot",

  canParse(req: RawRequest): boolean {
    try {
      const url = new URL(req.url);
      const hostname = url.hostname.toLowerCase();
      const path = url.pathname;

      if (HUBSPOT_LOADER_HOSTS.has(hostname)) return true;

      const isHubSpotHost =
        hostname === "track.hubspot.com" || hostname.endsWith(".hubspot.com");
      const isTrackingPixel =
        path.includes("__ptq.gif") || path.includes("__ptbe.gif");

      return isHubSpotHost && isTrackingPixel;
    } catch {
      return false;
    }
  },

  parse(req: RawRequest): DecodedEvent {
    const url = new URL(req.url);
    const hostname = url.hostname.toLowerCase();
    const params = url.searchParams;

    if (HUBSPOT_LOADER_HOSTS.has(hostname) || url.pathname.endsWith(".js")) {
      const portalId = url.pathname.match(/\/(\d+)\.js$/i)?.[1];
      const standard: Parameter[] = [];
      const context: Parameter[] = [];
      if (portalId) {
        standard.push(makeParam("hubspot", "portal_id", portalId, "standard", "id"));
      }
      params.forEach((v, k) => {
        context.push(makeParam("hubspot", k, v, "context"));
      });
      return {
        platform: "hubspot",
        eventName: "SDK Load",
        standardParameters: standard,
        customParameters: [],
        contextParameters: context,
        meta: {
          ...(portalId ? { projectId: portalId, measurementId: portalId } : {}),
          protocol: "HubSpot Tracking SDK",
        },
      };
    }

    const projectId = params.get("a") ?? "";
    const measurementId = params.get("a") ?? "";

    const standard: Parameter[] = [];
    const context: Parameter[] = [];

    const addParam = (key: string, category: "standard" | "context", type?: "id" | "boolean" | "url" | "timestamp" | "json") => {
      const val = params.get(key);
      if (val !== null && val !== "") {
        const param = makeParam("hubspot", key, val, category, type);
        if (category === "standard") {
          standard.push(param);
        } else {
          context.push(param);
        }
      }
    };

    addParam("a", "standard", "id");
    addParam("nc", "standard", "boolean");

    addParam("vi", "context", "id");
    addParam("u", "context", "id");
    addParam("k", "context");
    addParam("bfp", "context", "id");
    addParam("pu", "context", "url");
    addParam("t", "context");
    addParam("r", "context", "url");
    addParam("sd", "context");
    addParam("cts", "context", "timestamp");
    addParam("b", "context", "json");
    addParam("i", "context", "json");
    addParam("l", "context");
    addParam("cp", "context");
    addParam("cs", "context");
    addParam("ck", "context");
    addParam("cc", "context");

    return {
      platform: "hubspot",
      eventName: "PageView",
      standardParameters: standard,
      customParameters: [],
      contextParameters: context,
      meta: {
        projectId,
        measurementId,
        protocol: "HubSpot Tracking",
      },
    };
  },
};