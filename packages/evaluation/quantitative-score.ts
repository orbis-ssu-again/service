/**
 * Quantitative contribution scoring baseline
 *
 * Purpose:
 * - Convert GitHub contribution activities into a transparent numeric score.
 * - Keep raw activity volume as an input, then adjust it by change impact and
 *   quality-risk penalties.
 *
 * Score model:
 * - basePoints: fixed value by activity type.
 * - impactPoints: extra value from changed lines or changed files.
 * - bonusPoints: reserved for future positive signals.
 * - penaltyPoints: deductions for trivial work or risky large changes.
 * - normalizedScore: totalScore converted to a 0-100 scale.
 *
 * Tuning guide:
 * - Change DEFAULT_QUANTITATIVE_SCORE_WEIGHTS first when adjusting policy.
 * - Increase normalizationTarget if normal active contributors score too high.
 * - Lower per-activity base points before changing the calculation flow.
 */
export const QUANTITATIVE_SCORE_VERSION = "quantitative-v1";

export type ContributionActivityType =
  | "merged_pr"
  | "resolved_issue"
  | "code_review"
  | "commit"
  | "test_change"
  | "documentation_change";

export type ContributionActivity = {
  id: string;
  type: ContributionActivityType;
  repositoryName: string;
  occurredAt: string;
  additions?: number;
  deletions?: number;
  filesChanged?: number;
  isTrivial?: boolean;
};

export type QuantitativeScoreBreakdown = {
  activityId: string;
  activityType: ContributionActivityType;
  repositoryName: string;
  basePoints: number;
  impactPoints: number;
  bonusPoints: number;
  penaltyPoints: number;
  totalPoints: number;
  reasons: string[];
};

export type QuantitativeScoreResult = {
  version: typeof QUANTITATIVE_SCORE_VERSION;
  totalScore: number;
  normalizedScore: number;
  activityCount: number;
  breakdown: QuantitativeScoreBreakdown[];
};

export type QuantitativeScoreWeights = {
  basePoints: Record<ContributionActivityType, number>;
  trivialActivityPenalty: number;
  largeChangeWithoutTestsPenalty: number;
  impactPoints: {
    small: number;
    medium: number;
    large: number;
  };
  normalizationTarget: number;
};

export const DEFAULT_QUANTITATIVE_SCORE_WEIGHTS: QuantitativeScoreWeights = {
  // Main policy knobs: edit these values to rebalance activity importance.
  basePoints: {
    merged_pr: 20,
    resolved_issue: 10,
    code_review: 5,
    commit: 2,
    test_change: 6,
    documentation_change: 4,
  },
  // Penalties discourage low-signal or risky activity inflation.
  trivialActivityPenalty: 8,
  largeChangeWithoutTestsPenalty: 10,
  // Impact is intentionally capped by coarse buckets to avoid line-count gaming.
  impactPoints: {
    small: 2,
    medium: 6,
    large: 12,
  },
  // Total score that maps to normalizedScore 100.
  normalizationTarget: 160,
};

export function calculateQuantitativeContributionScore(
  activities: ContributionActivity[],
  weights: QuantitativeScoreWeights = DEFAULT_QUANTITATIVE_SCORE_WEIGHTS,
): QuantitativeScoreResult {
  const breakdown = activities.map((activity) =>
    scoreContributionActivity(activity, activities, weights),
  );
  const totalScore = clamp(
    breakdown.reduce((sum, item) => sum + item.totalPoints, 0),
    0,
    Number.MAX_SAFE_INTEGER,
  );

  return {
    version: QUANTITATIVE_SCORE_VERSION,
    totalScore,
    normalizedScore: Math.round(
      clamp((totalScore / weights.normalizationTarget) * 100, 0, 100),
    ),
    activityCount: activities.length,
    breakdown,
  };
}

function scoreContributionActivity(
  activity: ContributionActivity,
  allActivities: ContributionActivity[],
  weights: QuantitativeScoreWeights,
): QuantitativeScoreBreakdown {
  const reasons: string[] = [];
  const basePoints = weights.basePoints[activity.type];
  reasons.push(`${activity.type} base +${basePoints}`);

  const impactPoints = calculateImpactPoints(activity, weights);
  if (impactPoints > 0) {
    reasons.push(`change impact +${impactPoints}`);
  }

  const bonusPoints = 0;

  let penaltyPoints = 0;
  if (activity.isTrivial) {
    penaltyPoints += weights.trivialActivityPenalty;
    reasons.push(`trivial activity -${weights.trivialActivityPenalty}`);
  }
  if (isLargeChangeWithoutTests(activity, allActivities)) {
    penaltyPoints += weights.largeChangeWithoutTestsPenalty;
    reasons.push(
      `large change without nearby test evidence -${weights.largeChangeWithoutTestsPenalty}`,
    );
  }

  return {
    activityId: activity.id,
    activityType: activity.type,
    repositoryName: activity.repositoryName,
    basePoints,
    impactPoints,
    bonusPoints,
    penaltyPoints,
    totalPoints: clamp(
      basePoints + impactPoints + bonusPoints - penaltyPoints,
      0,
      100,
    ),
    reasons,
  };
}

function calculateImpactPoints(
  activity: ContributionActivity,
  weights: QuantitativeScoreWeights,
) {
  const changedLines = (activity.additions ?? 0) + (activity.deletions ?? 0);
  const filesChanged = activity.filesChanged ?? 0;

  if (changedLines >= 500 || filesChanged >= 15) {
    return weights.impactPoints.large;
  }
  if (changedLines >= 120 || filesChanged >= 5) {
    return weights.impactPoints.medium;
  }
  if (changedLines > 0 || filesChanged > 0) {
    return weights.impactPoints.small;
  }

  return 0;
}

function isLargeChangeWithoutTests(
  activity: ContributionActivity,
  allActivities: ContributionActivity[],
) {
  if (activity.type !== "merged_pr") {
    return false;
  }

  const changedLines = (activity.additions ?? 0) + (activity.deletions ?? 0);
  const filesChanged = activity.filesChanged ?? 0;
  const isLargeChange = changedLines >= 500 || filesChanged >= 15;

  if (!isLargeChange) {
    return false;
  }

  return !allActivities.some(
    (candidate) =>
      candidate.type === "test_change" &&
      candidate.repositoryName === activity.repositoryName,
  );
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}
