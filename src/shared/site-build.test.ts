import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { PLATFORM_INFO } from "../core/types";
import { PARSERS } from "../parsers";
import { GLYPHS } from "../sidepanel/components/PlatformIcon";

const ROOT = resolve(__dirname, "..", "..");
const DIST_SITE = resolve(ROOT, "dist-site");

describe("decoder.spelucin.pro static site build", () => {
  it("builds landing page, privacy policy, CNAME, and syncs every active parser and mark", () => {
    execFileSync("node", ["scripts/build-site.mjs"], {
      cwd: ROOT,
      stdio: "pipe",
    });

    const indexPath = resolve(DIST_SITE, "index.html");
    const privacyPath = resolve(DIST_SITE, "privacy", "index.html");
    const cnamePath = resolve(DIST_SITE, "CNAME");

    expect(existsSync(indexPath)).toBe(true);
    expect(existsSync(privacyPath)).toBe(true);
    expect(existsSync(cnamePath)).toBe(true);
    expect(existsSync(resolve(DIST_SITE, "styles.css"))).toBe(true);
    expect(existsSync(resolve(DIST_SITE, "fonts", "GeistVF.woff2"))).toBe(true);
    expect(existsSync(resolve(DIST_SITE, "fonts", "GeistMonoVF.woff2"))).toBe(true);
    expect(existsSync(resolve(DIST_SITE, "icons", "icon.svg"))).toBe(true);
    expect(existsSync(resolve(DIST_SITE, "sitemap.xml"))).toBe(true);

    expect(readFileSync(cnamePath, "utf8").trim()).toBe("decoder.spelucin.pro");

    const indexHtml = readFileSync(indexPath, "utf8");
    const privacyHtml = readFileSync(privacyPath, "utf8");
    const manifest = JSON.parse(
      readFileSync(resolve(ROOT, "manifest.json"), "utf8")
    ) as { version: string };

    expect(indexHtml).toContain(`v${manifest.version}`);
    expect(indexHtml).toContain("https://decoder.spelucin.pro/");

    // Every active parser must have an official SVG glyph and appear on the landing page.
    const activePlatforms = [
      ...new Set(
        PARSERS.map((p) => p.platform).filter(
          (id): id is Exclude<typeof id, "unknown"> => id !== "unknown"
        )
      ),
    ];

    for (const platform of activePlatforms) {
      expect(GLYPHS[platform]).toBeDefined();
      expect(indexHtml).toContain(PLATFORM_INFO[platform].label);
    }

    // At least 8 distinct sections on the main landing page.
    const sectionMatches = indexHtml.match(/<section\b/g) ?? [];
    expect(sectionMatches.length).toBeGreaterThanOrEqual(8);

    // Every ## heading in docs/privacy-policy.md must appear in /privacy/.
    const privacyMd = readFileSync(
      resolve(ROOT, "docs", "privacy-policy.md"),
      "utf8"
    );
    const mdHeadings = [...privacyMd.matchAll(/^##\s+(.+)$/gm)]
      .map((m) => m[1]?.trim() ?? "")
      .filter(Boolean);
    expect(mdHeadings.length).toBeGreaterThan(0);
    for (const heading of mdHeadings) {
      expect(privacyHtml).toContain(heading);
    }

    // Humanizer & privacy guardrails: no em/en dashes, no curly quotes, no third-party scripts.
    for (const html of [indexHtml, privacyHtml]) {
      expect(html).not.toMatch(/[\u2013\u2014]/);
      expect(html).not.toMatch(/[\u2018\u2019\u201c\u201d]/);
      expect(html).not.toMatch(/<script[^>]+src=["']https?:\/\//i);
    }
  });
});
