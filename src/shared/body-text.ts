// Serializes request bodies for capture. Shared by every page-level hook:
// the main-world fetch/XHR/sendBeacon patchers need it, and tests exercise
// it directly.
//
// fbevents.js sends its pixel calls as sendBeacon(url, FormData) — a body
// type that used to be dropped on the floor, losing every Meta parameter.
// FormData copies its string entries into URLSearchParams (which handles
// the encoding); File/Blob entries are skipped since binary uploads are
// never readable beacon payloads.

const MAX_BODY_CHARS = 256 * 1024;

/** Text form of a request body, or undefined when it isn't serializable. */
export function bodyToString(body: unknown): string | undefined {
  try {
    if (typeof body === "string") {
      return body.length <= MAX_BODY_CHARS ? body : undefined;
    }
    if (body instanceof URLSearchParams) {
      const text = body.toString();
      return text.length <= MAX_BODY_CHARS ? text : undefined;
    }
    if (typeof FormData !== "undefined" && body instanceof FormData) {
      const params = new URLSearchParams();
      for (const [key, value] of body) {
        if (typeof value !== "string") continue; // File/Blob entries
        params.append(key, value);
      }
      const text = params.toString();
      if (text.length === 0 || text.length > MAX_BODY_CHARS) return undefined;
      return text;
    }
  } catch {
    // Never let capture break the page's requests.
  }
  return undefined;
}
