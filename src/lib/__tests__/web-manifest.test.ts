import { readFileSync } from "node:fs";

import sharp from "sharp";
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

  it.each([192, 512])("uses an opaque %ipx tile with the mark inside the safe circle", async (size) => {
    const src = `/mataresit-tile-${size}.png`;
    expect(manifest.icons).toContainEqual({
      src,
      sizes: `${size}x${size}`,
      type: "image/png",
      purpose: "any maskable",
    });

    const image = sharp(`public${src}`);
    expect((await image.metadata()).format).toBe("png");
    const { data, info } = await image
      .toColourspace("srgb").ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    expect(info).toMatchObject({ width: size, height: size, channels: 4 });

    // The plate is Panel ink (#101614); only pixels of the mark need to survive.
    // https://www.w3.org/TR/appmanifest/#icon-masks defines a centered 40% radius.
    const center = (size - 1) / 2;
    const safeRadiusSquared = (size * 0.4) ** 2;
    let nonOpaquePixels = 0;
    let markPixels = 0;
    let clippedMarkPixels = 0;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const offset = (y * size + x) * 4;
        if (data[offset + 3] !== 255) nonOpaquePixels++;
        if (data[offset] === 0x10 && data[offset + 1] === 0x16 && data[offset + 2] === 0x14) continue;
        markPixels++;
        if ((x - center) ** 2 + (y - center) ** 2 > safeRadiusSquared) clippedMarkPixels++;
      }
    }
    expect(nonOpaquePixels, "non-opaque pixels").toBe(0);
    expect(markPixels, "mark pixels on the plate").toBeGreaterThan(0);
    expect(clippedMarkPixels, "mark pixels outside the safe circle").toBe(0);
  });
});
