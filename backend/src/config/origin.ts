export function resolveTrustedOrigin(value: string | undefined, production: boolean): string {
  if (production && !value) {
    throw new Error("Set TRUSTED_ORIGIN to an explicit HTTPS origin in production.");
  }

  const origin = value ?? "http://localhost:5173";
  const parsed = URL.canParse(origin) ? new URL(origin) : null;
  if (!parsed || parsed.origin !== origin || !["http:", "https:"].includes(parsed.protocol)) {
    throw new Error("TRUSTED_ORIGIN must be an exact HTTP or HTTPS origin without a path or trailing slash.");
  }
  if (production && parsed.protocol !== "https:") {
    throw new Error("Set TRUSTED_ORIGIN to an explicit HTTPS origin in production.");
  }
  return origin;
}
