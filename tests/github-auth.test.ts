import assert from "node:assert/strict";
import test from "node:test";
import type { User } from "@supabase/supabase-js";
import { getGitHubIdentityFromUser } from "../packages/github/identity";
import { normalizeDeveloperOnboarding } from "../packages/github/onboarding";
import { safeGitHubRedirectPath } from "../packages/github/redirect";
import { canReportIntentTransaction } from "../packages/auth/chain-intent-access";

function createUser(overrides: Partial<User> = {}) {
  return {
    id: "gidan-user-id",
    app_metadata: {},
    aud: "authenticated",
    created_at: "2026-07-26T00:00:00.000Z",
    user_metadata: {},
    identities: [],
    ...overrides,
  } as User;
}

test("maps a GitHub identity to the GIDAN session shape", () => {
  const user = createUser({
    identities: [
      {
        id: "12345",
        identity_id: "identity-id",
        user_id: "gidan-user-id",
        identity_data: {
          provider_id: "12345",
          user_name: "gidan-dev",
          full_name: "GIDAN Developer",
          avatar_url: "https://avatars.githubusercontent.com/u/12345?v=4",
        },
        provider: "github",
        created_at: "2026-07-26T00:00:00.000Z",
        updated_at: "2026-07-26T00:00:00.000Z",
      },
    ],
  });

  assert.deepEqual(getGitHubIdentityFromUser(user), {
    gidanUserId: "gidan-user-id",
    githubUserId: 12345,
    login: "gidan-dev",
    name: "GIDAN Developer",
    avatarUrl: "https://avatars.githubusercontent.com/u/12345?v=4",
  });
});

test("falls back to user metadata and a generated avatar URL", () => {
  const user = createUser({
    user_metadata: {
      user_name: "fallback-user",
      name: "Fallback User",
    },
    identities: [
      {
        id: "67890",
        identity_id: "identity-id",
        user_id: "gidan-user-id",
        identity_data: {},
        provider: "github",
        created_at: "2026-07-26T00:00:00.000Z",
        updated_at: "2026-07-26T00:00:00.000Z",
      },
    ],
  });

  assert.deepEqual(getGitHubIdentityFromUser(user), {
    gidanUserId: "gidan-user-id",
    githubUserId: 67890,
    login: "fallback-user",
    name: "Fallback User",
    avatarUrl: "https://github.com/fallback-user.png",
  });
});

test("rejects users without a valid GitHub identity", () => {
  assert.equal(getGitHubIdentityFromUser(createUser()), null);

  const invalidUser = createUser({
    identities: [
      {
        id: "not-a-number",
        identity_id: "identity-id",
        user_id: "gidan-user-id",
        identity_data: {
          user_name: "gidan-dev",
        },
        provider: "github",
        created_at: "2026-07-26T00:00:00.000Z",
        updated_at: "2026-07-26T00:00:00.000Z",
      },
    ],
  });

  assert.equal(getGitHubIdentityFromUser(invalidUser), null);
});

test("keeps safe in-app redirects after GitHub login", () => {
  assert.equal(
    safeGitHubRedirectPath("/sponsors/profile"),
    "/sponsors/profile",
  );
  assert.equal(
    safeGitHubRedirectPath("/sponsors/profile?from=offer"),
    "/sponsors/profile?from=offer",
  );
});

test("rejects external or API redirects after GitHub login", () => {
  assert.equal(
    safeGitHubRedirectPath("https://example.com"),
    "/developer/github",
  );
  assert.equal(
    safeGitHubRedirectPath("//example.com"),
    "/developer/github",
  );
  assert.equal(
    safeGitHubRedirectPath("/api/auth/signout"),
    "/developer/github",
  );
});

test("creates a developer profile only from an explicit acknowledged request", () => {
  assert.deepEqual(
    normalizeDeveloperOnboarding({
      displayName: "  Hyeonu Kim  ",
      consentAcknowledged: true,
    }),
    { displayName: "Hyeonu Kim" },
  );

  // A redirect path can no longer stand in for consent.
  assert.equal(normalizeDeveloperOnboarding({ displayName: "Hyeonu Kim" }), null);
  assert.equal(
    normalizeDeveloperOnboarding({
      displayName: "Hyeonu Kim",
      consentAcknowledged: "true",
    }),
    null,
  );
  assert.equal(
    normalizeDeveloperOnboarding({ displayName: "K", consentAcknowledged: true }),
    null,
  );
  assert.equal(
    normalizeDeveloperOnboarding({
      displayName: "x".repeat(81),
      consentAcknowledged: true,
    }),
    null,
  );
  assert.equal(normalizeDeveloperOnboarding({ consentAcknowledged: true }), null);
});

// --- Who may report a wallet intent's transaction hash ---------------------
//
// A Safe execution happens outside the product and may need several owners, so
// the administrator holding the hash is often not the one who prepared the
// intent. Relaxing that for Safe intents must not relax it for EOA ones.

function accessAdminStub(role: string | null) {
  return {
    from(table: string) {
      assert.equal(table, "users");
      const builder = {
        select: () => builder,
        eq: () => builder,
        maybeSingle: () =>
          Promise.resolve({ data: role === "admin" ? { id: "u" } : null }),
      };
      return builder;
    },
  };
}

test("lets the preparer report their own intent", async () => {
  const allowed = await canReportIntentTransaction({
    admin: accessAdminStub(null) as never,
    userId: "preparer",
    intent: { execution_mode: "eoa", submitted_by_user_id: "preparer" },
  });
  assert.equal(allowed, true);
});

test("refuses another user on an EOA intent even when they are an admin", async () => {
  // The EOA path asked one specific wallet to sign; a different user offering a
  // hash is not a workflow this product has.
  const allowed = await canReportIntentTransaction({
    admin: accessAdminStub("admin") as never,
    userId: "someone-else",
    intent: { execution_mode: "eoa", submitted_by_user_id: "preparer" },
  });
  assert.equal(allowed, false);
});

test("lets a different administrator report a Safe intent", async () => {
  const allowed = await canReportIntentTransaction({
    admin: accessAdminStub("admin") as never,
    userId: "other-admin",
    intent: { execution_mode: "safe", submitted_by_user_id: "preparer" },
  });
  assert.equal(allowed, true);
});

test("refuses a non-administrator on a Safe intent", async () => {
  const allowed = await canReportIntentTransaction({
    admin: accessAdminStub("developer") as never,
    userId: "outsider",
    intent: { execution_mode: "safe", submitted_by_user_id: "preparer" },
  });
  assert.equal(allowed, false);
});
