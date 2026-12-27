import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("request persistence flusher", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal("chrome", { storage: { session: {} } });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("clears pending writes before allowing later captures to persist", async () => {
    const { createFlusher } = await import("./store");
    const calls: string[] = [];
    const flusher = createFlusher(async (value: string) => {
      calls.push(`write:${value}`);
    }, 60_000);

    flusher.push("before-clear");
    await flusher.clearAndRun(async () => {
      calls.push("clear");
    });
    flusher.push("after-clear");
    await flusher.flushNow();

    expect(calls).toEqual(["clear", "write:after-clear"]);
  });
});
