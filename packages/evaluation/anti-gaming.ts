import type { ContributionActivity } from "./quantitative-score";

// TODO: 빈 커밋, 중복 활동, 재사용된 evidence를 제외 대상으로 명확히 분류할 것.
export type AntiGamingSignal = {
  id: string;
  severity: "low" | "medium" | "high";
  reason: string;
  evidenceIds: string[];
};

export function detectAntiGamingSignals(
  activities: ContributionActivity[],
): AntiGamingSignal[] {
  const signals: AntiGamingSignal[] = [];
  const commits = activities.filter((activity) => activity.type === "commit");
  const testChanges = activities.filter(
    (activity) => activity.type === "test_change",
  );
  const documentationChanges = activities.filter(
    (activity) => activity.type === "documentation_change",
  );
  const changedLines = activities.reduce(
    (sum, activity) => sum + (activity.additions ?? 0) + (activity.deletions ?? 0),
    0,
  );

  if (commits.length >= 10 && changedLines < 80) {
    signals.push({
      id: "commit-splitting",
      severity: "medium",
      reason: "Many commits with low total change volume may indicate activity splitting.",
      evidenceIds: commits.map((activity) => activity.id),
    });
  }

  if (changedLines >= 500 && testChanges.length === 0) {
    signals.push({
      id: "large-change-without-tests",
      severity: "high",
      reason: "Large code changes have no nearby test evidence.",
      evidenceIds: activities.map((activity) => activity.id),
    });
  }

  if (documentationChanges.length > 0 && testChanges.length === 0 && changedLines >= 120) {
    signals.push({
      id: "docs-heavy-no-tests",
      severity: "low",
      reason: "Documentation evidence exists, but no test evidence was found for a material change.",
      evidenceIds: documentationChanges.map((activity) => activity.id),
    });
  }

  return signals;
}
