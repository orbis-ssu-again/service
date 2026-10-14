/**
 * Every NEXT_PUBLIC_ read here must be a literal `process.env.NAME` expression.
 *
 * Next.js inlines these values into the browser bundle by statically replacing
 * that exact expression at build time. A computed read -- `process.env[name]`
 * with `name` in a variable -- is invisible to that substitution, so the value
 * is simply absent client-side and every caller throws
 * "... environment variable is required" no matter how the environment is
 * configured. That is what broke MetaMask login: `hasSupabasePublicConfig`
 * happened to use literal access and worked, while `getSupabasePublicConfig`
 * went through a helper and did not.
 */

function required(name: string, value: string | undefined) {
  const trimmed = value?.trim();

  if (!trimmed) {
    throw new Error(`${name} environment variable is required.`);
  }

  return trimmed;
}

export function hasSupabasePublicConfig() {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() &&
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim(),
  );
}

export function getSupabasePublicConfig() {
  return {
    url: required(
      "NEXT_PUBLIC_SUPABASE_URL",
      process.env.NEXT_PUBLIC_SUPABASE_URL,
    ),
    publishableKey: required(
      "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    ),
  };
}

/** Server only. Never inlined, so this one is safe either way. */
export function getSupabaseSecretKey() {
  return required("SUPABASE_SECRET_KEY", process.env.SUPABASE_SECRET_KEY);
}
