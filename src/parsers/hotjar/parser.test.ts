import { describe, expect, it } from "vitest";
import { HotjarParser } from "./parser";
import { queryParams, rawRequest } from "../../test/fixtures";

describe("HotjarParser", () => {
  it("accepts Hotjar script and insights hosts", () => {
    expect(HotjarParser.canParse(rawRequest("https://static.hotjar.com/c/hotjar-12345.js?sv=6"))).toBe(true);
    expect(HotjarParser.canParse(rawRequest("https://in.hotjar.com/api/v2/client/sites/12345/visit-data"))).toBe(true);
    expect(HotjarParser.canParse(rawRequest("https://insights.hotjar.com/s/12345.json"))).toBe(true);
    expect(HotjarParser.canParse(rawRequest("https://example.com/hotjar-12345.js"))).toBe(false);
  });

  it("extracts siteId from SDK loader, config, and identify/event payloads", () => {
    const sdk = HotjarParser.parse(
      rawRequest("https://static.hotjar.com/c/hotjar-98765.js?sv=6", {
        queryParams: queryParams("sv=6"),
      })
    );
    expect(sdk.eventName).toBe("SDK Load");
    expect(sdk.meta.projectId).toBe("98765");

    const identify = HotjarParser.parse(
      rawRequest("https://in.hotjar.com/api/v2/client/sites/98765/identify", {
        method: "POST",
        body: {
          user_id: "u-9",
          user_attributes: { plan: "enterprise" },
        },
      })
    );
    expect(identify.eventName).toBe("identify");
    expect(identify.meta.projectId).toBe("98765");
    expect(identify.customParameters.some((p) => p.key === "plan" && p.value === "enterprise")).toBe(true);
  });
});
