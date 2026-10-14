export const DISPUTE_INSIGHT_RESULT_VERSION =
  "gidan.dispute-insight-result.v1";
export const DISPUTE_INSIGHT_PROMPT_VERSION =
  "gidan.dispute-insight.v1";

export type DisputeAiRedaction = {
  id: string;
  title: string;
  evidenceType:
    | "statement"
    | "github"
    | "document"
    | "timeline"
    | "other";
  redactedText: string;
  contentSha256: string;
};

export type DisputeInsightFinding = {
  statement: string;
  evidenceIds: string[];
};

export type DisputeInsightResult = {
  version: typeof DISPUTE_INSIGHT_RESULT_VERSION;
  promptVersion: typeof DISPUTE_INSIGHT_PROMPT_VERSION;
  provider: "gemini";
  model: string;
  summary: string;
  facts: DisputeInsightFinding[];
  uncertainties: DisputeInsightFinding[];
  evidenceReferences: string[];
  isNonBinding: true;
};

export const DISPUTE_INSIGHT_RESULT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    version: {
      type: "string",
      enum: [DISPUTE_INSIGHT_RESULT_VERSION],
    },
    promptVersion: {
      type: "string",
      enum: [DISPUTE_INSIGHT_PROMPT_VERSION],
    },
    provider: { type: "string", enum: ["gemini"] },
    model: { type: "string" },
    summary: { type: "string" },
    facts: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          statement: { type: "string" },
          evidenceIds: {
            type: "array",
            items: { type: "string" },
          },
        },
        required: ["statement", "evidenceIds"],
      },
    },
    uncertainties: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        properties: {
          statement: { type: "string" },
          evidenceIds: {
            type: "array",
            items: { type: "string" },
          },
        },
        required: ["statement", "evidenceIds"],
      },
    },
    evidenceReferences: {
      type: "array",
      items: { type: "string" },
    },
    isNonBinding: { type: "boolean", enum: [true] },
  },
  required: [
    "version",
    "promptVersion",
    "provider",
    "model",
    "summary",
    "facts",
    "uncertainties",
    "evidenceReferences",
    "isNonBinding",
  ],
} as const;

export function isDisputeInsightResult(
  value: unknown,
): value is DisputeInsightResult {
  if (
    !isRecord(value) ||
    !hasOnlyKeys(value, [
      "version",
      "promptVersion",
      "provider",
      "model",
      "summary",
      "facts",
      "uncertainties",
      "evidenceReferences",
      "isNonBinding",
    ])
  ) {
    return false;
  }

  return (
    value.version === DISPUTE_INSIGHT_RESULT_VERSION &&
    value.promptVersion === DISPUTE_INSIGHT_PROMPT_VERSION &&
    value.provider === "gemini" &&
    isBoundedString(value.model, 1, 120) &&
    isBoundedString(value.summary, 1, 12000) &&
    isFindingArray(value.facts) &&
    isFindingArray(value.uncertainties) &&
    isBoundedStringArray(value.evidenceReferences, 100, 100) &&
    new Set(value.evidenceReferences).size ===
      value.evidenceReferences.length &&
    value.isNonBinding === true
  );
}

export function assertDisputeInsightEvidenceReferences(
  result: DisputeInsightResult,
  redactions: DisputeAiRedaction[],
) {
  const allowedIds = new Set(redactions.map((redaction) => redaction.id));
  const citedIds = [
    ...result.evidenceReferences,
    ...result.facts.flatMap((finding) => finding.evidenceIds),
    ...result.uncertainties.flatMap((finding) => finding.evidenceIds),
  ];

  if (citedIds.some((id) => !allowedIds.has(id))) {
    throw new Error("Dispute insight cited evidence outside the redacted set.");
  }
}

function isFindingArray(value: unknown): value is DisputeInsightFinding[] {
  return (
    Array.isArray(value) &&
    value.length <= 50 &&
    value.every(
      (item) =>
        isRecord(item) &&
        hasOnlyKeys(item, ["statement", "evidenceIds"]) &&
        isBoundedString(item.statement, 1, 4000) &&
        isBoundedStringArray(item.evidenceIds, 20, 100) &&
        item.evidenceIds.length > 0 &&
        new Set(item.evidenceIds).size === item.evidenceIds.length,
    )
  );
}

function isBoundedStringArray(
  value: unknown,
  maximumItems: number,
  maximumLength: number,
): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= maximumItems &&
    value.every((item) =>
      isBoundedString(item, 1, maximumLength),
    )
  );
}

function isBoundedString(
  value: unknown,
  minimum: number,
  maximum: number,
): value is string {
  return (
    typeof value === "string" &&
    value.length >= minimum &&
    value.length <= maximum
  );
}

function hasOnlyKeys(
  value: Record<string, unknown>,
  expectedKeys: string[],
) {
  const keys = Object.keys(value);
  return (
    keys.length === expectedKeys.length &&
    keys.every((key) => expectedKeys.includes(key))
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
