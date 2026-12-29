import { describe, expect, it } from "vitest";
import { AmplitudeParser } from "./parser";
import { rawRequest } from "../../test/fixtures";

describe("AmplitudeParser.canParse", () => {
  it("accepts Amplitude HTTP API hosts", () => {
    expect(
      AmplitudeParser.canParse(rawRequest("https://api.amplitude.com/2/httpapi?api_key=k"))
    ).toBe(true);
    expect(
      AmplitudeParser.canParse(rawRequest("https://api2.amplitude.com/2/httpapi"))
    ).toBe(true);
    expect(
      AmplitudeParser.canParse(rawRequest("https://api.eu.amplitude.com/2/httpapi"))
    ).toBe(true);
    expect(
      AmplitudeParser.canParse(rawRequest("https://analytics.amplitude.com/2/httpapi"))
    ).toBe(true);
  });

  it("accepts CDN SDK loader scripts and rejects unrelated hosts", () => {
    expect(
      AmplitudeParser.canParse(
        rawRequest("https://cdn.amplitude.com/libs/amplitude-4.5.2-min.gz.js")
      )
    ).toBe(true);
    expect(AmplitudeParser.canParse(rawRequest("https://example.com/2/httpapi"))).toBe(false);
  });
});

describe("AmplitudeParser.parse", () => {
  it("decodes cdn.amplitude.com SDK loads with library version or script key", () => {
    const legacy = AmplitudeParser.parse(
      rawRequest("https://cdn.amplitude.com/libs/amplitude-4.5.2-min.gz.js")
    );
    expect(legacy.platform).toBe("amplitude");
    expect(legacy.eventName).toBe("SDK Load");
    expect(legacy.meta.version).toBe("4.5.2");
    expect(legacy.meta.protocol).toBe("Amplitude SDK");

    const unified = AmplitudeParser.parse(
      rawRequest("https://cdn.amplitude.com/script/a1b2c3d4e5f60718293a4b5c.js")
    );
    expect(unified.eventName).toBe("SDK Load");
    expect(unified.meta.apiKey).toBe("a1b2c3d4e5f60718293a4b5c");
  });
  it("decodes an event from a JSON body", () => {
    const r = rawRequest("https://api.amplitude.com/2/httpapi", {
      method: "POST",
      body: {
        api_key: "SECRET",
        events: [
          {
            event_type: "Song Played",
            user_id: "u-1",
            device_id: "d-1",
            session_id: 1700000000,
            event_properties: { plan: "pro" },
            user_properties: { language: "en" },
          },
        ],
      },
    });
    const d = AmplitudeParser.parse(r);

    expect(d.platform).toBe("amplitude");
    expect(d.eventName).toBe("Song Played");
    expect(d.meta.apiKey).toBe("SECRET");
    expect(d.standardParameters.some((p) => p.key === "event_type")).toBe(true);
    expect(d.customParameters.some((p) => p.key === "plan")).toBe(true);
    expect(d.contextParameters.some((p) => p.key === "user_id")).toBe(true);
    expect(d.contextParameters.some((p) => p.key === "device_id")).toBe(true);
    expect(d.contextParameters.some((p) => p.key === "session_id")).toBe(true);
    expect(d.contextParameters.some((p) => p.key === "language")).toBe(true);
    expect(d.contextParameters.some((p) => p.key === "timestamp")).toBe(false);
  });

  it("reads the API key from the URL when present", () => {
    const r = rawRequest(
      "https://api.amplitude.com/?api_key=URLKEY&e=" +
        encodeURIComponent('[{"event_type":"Login"}]')
    );
    const d = AmplitudeParser.parse(r);
    expect(d.meta.apiKey).toBe("URLKEY");
    expect(d.eventName).toBe("Login");
  });

  it("falls back to Unknown when the body carries no events", () => {
    const r = rawRequest("https://api.amplitude.com/", { method: "POST" });
    expect(AmplitudeParser.parse(r).eventName).toBe("Unknown");
  });
});
