import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

describe("web app manifest", () => {
  const html = new DOMParser().parseFromString(readFileSync("index.html", "utf8"), "text/html");
  const manifest = JSON.parse(readFileSync("public/manifest.webmanifest", "utf8"));

  it("links the standalone app from the page and matches its theme", () => {
    const links = html.head.querySelectorAll('link[rel="manifest"]');
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute("href")).toBe("/manifest.webmanifest");
    expect(manifest).toMatchObject({
      name: "Mataresit",
      start_url: "/",
      scope: "/",
      display: "standalone",
      theme_color: html.head.querySelector('meta[name="theme-color"]')?.getAttribute("content"),
      background_color: "#F1F2EE",
    });
  });

  it.each([192, 512])("uses the mask-safe %ipx tile at its actual size", (size) => {
    const src = `/mataresit-tile-${size}.png`;
    expect(manifest.icons).toContainEqual({
      src,
      sizes: `${size}x${size}`,
      type: "image/png",
      purpose: "any maskable",
    });

    // The first two fields of a PNG's IHDR chunk are its width and height.
    const png = readFileSync(`public${src}`);
    expect(png.toString("ascii", 12, 16)).toBe("IHDR");
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([size, size]);
  });
});
