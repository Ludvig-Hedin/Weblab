import { describe, expect, it } from "vitest";
import { boundedSize, toWebp, webpName } from "./webp";

describe("bounded WebP", () => {
  it("caps the longest side and keeps the shape", () => {
    expect(boundedSize(6000, 4000)).toEqual({ height: 1707, width: 2560 });
    expect(boundedSize(1200, 3000)).toEqual({ height: 2560, width: 1024 });
    expect(boundedSize(800, 600)).toEqual({ height: 600, width: 800 });
  });

  it("names the file .webp", () => {
    expect(webpName("Hero Photo.JPG")).toBe("Hero Photo.webp");
    expect(webpName("logo")).toBe("logo.webp");
  });

  it("leaves GIF, SVG and WebP alone", async () => {
    const files = ["image/gif", "image/svg+xml", "image/webp"].map(
      (type) => new File(["x"], "a", { type })
    );
    const results = await Promise.all(files.map((file) => toWebp(file)));
    expect(results.map((r) => r.file)).toEqual(files);
  });
});
