import { describe, expect, it } from "vitest";
import {
  buildVaultAssetUrl,
  isImageTarget,
  parseImageEmbedMeta,
  resolveImageSrc,
} from "./vaultAssets";

describe("vaultAssets", () => {
  it("detects supported image extensions", () => {
    expect(isImageTarget("cover_go_imagepipe_130543.webp")).toBe(true);
    expect(isImageTarget("diagram.PNG")).toBe(true);
    expect(isImageTarget("assets/photo.jpg")).toBe(true);
    expect(isImageTarget("My Note.md")).toBe(false);
    expect(isImageTarget("0 - Articles Index")).toBe(false);
  });

  it("parses obsidian image embed width and alt text", () => {
    expect(parseImageEmbedMeta("cover.webp")).toEqual({
      target: "cover.webp",
      alt: "cover.webp",
      width: undefined,
    });
    expect(parseImageEmbedMeta("cover.webp", "420")).toEqual({
      target: "cover.webp",
      alt: "cover.webp",
      width: 420,
    });
    expect(parseImageEmbedMeta("cover.webp", "Capa do post|600")).toEqual({
      target: "cover.webp",
      alt: "Capa do post",
      width: 600,
    });
  });

  it("resolves remote URLs, vault filenames, and relative paths", () => {
    const assets = {
      "cover.webp": "99 - Assets/cover.webp",
      "99 - assets/cover.webp": "99 - Assets/cover.webp",
      "blog/img.png": "blog/img.png",
    };

    expect(resolveImageSrc("https://example.com/a.png", assets)).toBe(
      "https://example.com/a.png"
    );
    expect(resolveImageSrc("cover.webp", assets)).toBe(
      buildVaultAssetUrl("99 - Assets/cover.webp")
    );
    expect(resolveImageSrc("./img.png", assets, "blog/post.md")).toBe(
      buildVaultAssetUrl("blog/img.png")
    );
    expect(resolveImageSrc("missing.png", assets)).toBeNull();
  });

  it("blocks SVG data URIs while allowing safe raster base64 data URIs", () => {
    expect(
      resolveImageSrc("data:image/svg+xml,<svg onload=alert(1)></svg>", {})
    ).toBeNull();
    expect(resolveImageSrc("data:image/png;base64,iVBORw0KGgo=", {})).toBe(
      "data:image/png;base64,iVBORw0KGgo="
    );
  });
});
