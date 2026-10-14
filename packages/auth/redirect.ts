/**
 * Validates a caller-supplied post-login path.
 *
 * Only same-origin, non-API application paths are allowed so that a crafted
 * `next` cannot bounce a freshly authenticated user to another origin or drive
 * an API route with their new session.
 */
export function safeRedirectPath(value: unknown, fallback: string) {
  if (typeof value !== "string") {
    return fallback;
  }

  const path = value.trim();
  if (
    !path.startsWith("/") ||
    path.startsWith("//") ||
    path.includes("\\") ||
    path.includes("\0")
  ) {
    return fallback;
  }

  try {
    const parsed = new URL(path, "https://gidan.local");
    if (
      parsed.origin !== "https://gidan.local" ||
      parsed.pathname.startsWith("/api/")
    ) {
      return fallback;
    }

    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}
