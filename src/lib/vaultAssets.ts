const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)$/i;

export function isImageTarget(target: string): boolean {
  return IMAGE_EXT_RE.test(target.trim());
}

export function buildVaultAssetUrl(relPath: string): string {
  const clean = relPath.replace(/^\/+/, "");
  const encoded = clean
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/");
  return `vault-asset://localhost/${encoded}`;
}

export function resolveImageSrc(
  rawTarget: string,
  assets: Record<string, string>,
  currentNotePath?: string | null
): string | null {
  const trimmed = rawTarget.trim();
  if (!trimmed) return null;

  if (
    /^https?:\/\//i.test(trimmed) ||
    /^data:image\/(png|jpe?g|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon);base64,/i.test(
      trimmed
    )
  ) {
    return trimmed;
  }

  let decoded = trimmed;
  try {
    decoded = decodeURIComponent(trimmed);
  } catch {
  }

  const normalized = decoded.replace(/^\.\//, "").replace(/^\/+/, "");
  const lower = normalized.toLowerCase();

  if (assets[lower]) {
    return buildVaultAssetUrl(assets[lower]);
  }

  if (currentNotePath) {
    const dirParts = currentNotePath.split("/").slice(0, -1);
    const relParts = decoded.split("/");
    const resolvedParts = [...dirParts];
    for (const seg of relParts) {
      if (!seg || seg === ".") continue;
      if (seg === "..") {
        resolvedParts.pop();
      } else {
        resolvedParts.push(seg);
      }
    }
    const candidate = resolvedParts.join("/").toLowerCase();
    if (assets[candidate]) {
      return buildVaultAssetUrl(assets[candidate]);
    }
  }

  const basename = lower.split("/").pop() || lower;
  if (assets[basename]) {
    return buildVaultAssetUrl(assets[basename]);
  }

  return null;
}

export function parseImageEmbedMeta(
  rawTarget: string,
  rawPipe?: string
): { target: string; alt: string; width?: number } {
  const target = rawTarget.trim();
  if (!rawPipe) {
    return { target, alt: target };
  }
  const parts = rawPipe.split("|").map((p) => p.trim()).filter(Boolean);
  let width: number | undefined;
  const altParts: string[] = [];
  for (const part of parts) {
    const dim = /^(\d{2,4})(?:x\d{2,4})?$/.exec(part);
    if (dim && width === undefined) {
      width = Number(dim[1]);
    } else {
      altParts.push(part);
    }
  }
  return {
    target,
    alt: altParts.join(" ") || target,
    width,
  };
}
