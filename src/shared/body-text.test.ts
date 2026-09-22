import { describe, expect, it } from "vitest";
import { bodyToString } from "./body-text";

describe("bodyToString", () => {
  it("passes strings through unchanged", () => {
    expect(bodyToString("v=2&tid=G-ABC123")).toBe("v=2&tid=G-ABC123");
  });

  it("serializes URLSearchParams", () => {
    const params = new URLSearchParams({ id: "123", ev: "PageView" });
    expect(bodyToString(params)).toBe("id=123&ev=PageView");
  });

  it("serializes FormData, the fbevents sendBeacon transport", () => {
    const fd = new FormData();
    fd.append("id", "123456789012345");
    fd.append("ev", "Purchase");
    fd.append("cd[value]", "49.95");
    fd.append("cd[currency]", "USD");
    expect(bodyToString(fd)).toBe(
      "id=123456789012345&ev=Purchase&cd%5Bvalue%5D=49.95&cd%5Bcurrency%5D=USD"
    );
  });

  it("skips File entries inside FormData", () => {
    const fd = new FormData();
    fd.append("id", "123");
    fd.append("upload", new File(["blob"], "photo.png"));
    fd.append("ev", "PageView");
    const text = bodyToString(fd);
    expect(text).toBe("id=123&ev=PageView");
    expect(text).not.toContain("upload");
  });

  it("returns undefined for an empty FormData", () => {
    expect(bodyToString(new FormData())).toBeUndefined();
  });

  it("returns undefined for unserializable body types", () => {
    expect(bodyToString(new Blob(["x"]))).toBeUndefined();
    expect(bodyToString(new ArrayBuffer(4))).toBeUndefined();
    expect(bodyToString(null)).toBeUndefined();
    expect(bodyToString(42)).toBeUndefined();
  });

  it("drops oversized bodies", () => {
    expect(bodyToString("x".repeat(300 * 1024))).toBeUndefined();
    const fd = new FormData();
    fd.append("bulk", "y".repeat(300 * 1024));
    expect(bodyToString(fd)).toBeUndefined();
  });
});
