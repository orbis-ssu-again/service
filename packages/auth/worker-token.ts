import { timingSafeEqual } from "node:crypto";

function matches(expected: string, provided: string) {
  const expectedBytes = Buffer.from(expected);
  const providedBytes = Buffer.from(provided);

  return (
    expectedBytes.length === providedBytes.length &&
    timingSafeEqual(expectedBytes, providedBytes)
  );
}

/**
 * Authorizes a background worker request.
 *
 * Two callers are accepted. Operators invoke these endpoints manually with the
 * worker's own token, and the platform scheduler invokes them with `CRON_SECRET`
 * — Vercel Cron sends `Authorization: Bearer $CRON_SECRET` and cannot be given a
 * per-worker token. Both are compared in constant time, and an unset secret is
 * never treated as a match, so a missing environment variable fails closed
 * rather than opening the endpoint.
 */
export function isAuthorizedWorkerRequest(
  request: Request,
  workerTokenEnvironmentName: string,
) {
  const provided = request.headers
    .get("authorization")
    ?.replace(/^Bearer\s+/i, "")
    .trim();

  if (!provided) {
    return false;
  }

  const candidates = [
    process.env[workerTokenEnvironmentName]?.trim(),
    process.env.CRON_SECRET?.trim(),
  ].filter((candidate): candidate is string => Boolean(candidate));

  // Compare against every configured secret rather than short-circuiting, so the
  // work done does not reveal which secret was supplied.
  return candidates.reduce(
    (authorized, candidate) => matches(candidate, provided) || authorized,
    false,
  );
}
