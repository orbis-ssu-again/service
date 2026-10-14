export type DeveloperOnboardingInput = {
  displayName?: unknown;
  consentAcknowledged?: unknown;
};

export type NormalizedDeveloperOnboarding = {
  displayName: string;
};

/**
 * Validates an explicit developer onboarding request.
 *
 * A developer profile is only created when the person actively asks for one and
 * acknowledges what the role entails, so both a usable display name and an
 * explicit acknowledgement are required. Returns null when either is missing.
 */
export function normalizeDeveloperOnboarding(
  input: DeveloperOnboardingInput,
): NormalizedDeveloperOnboarding | null {
  if (input.consentAcknowledged !== true) {
    return null;
  }

  if (typeof input.displayName !== "string") {
    return null;
  }

  const displayName = input.displayName.trim();
  if (displayName.length < 2 || displayName.length > 80) {
    return null;
  }

  return { displayName };
}
