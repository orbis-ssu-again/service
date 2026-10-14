import {
  getAddress,
  isAddress,
  keccak256,
  stringToHex,
  type Address,
  type Hex,
} from "viem";

export const LISTING_SCHEMA_VERSION = "gidan.listing.v2" as const;
export const AGREEMENT_SCHEMA_VERSION = "gidan.agreement.v1" as const;

const UUID_V4_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const BYTES32_PATTERN = /^0x[0-9a-f]{64}$/;
const DECIMAL_PATTERN = /^(0|[1-9][0-9]*)$/;
const CONTROL_CHARACTER_PATTERN =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const ALLOWED_ATTACHMENT_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "text/plain",
]);

export type ListingSourceType = "direct_offer" | "open_rfp";

export type CanonicalMilestoneInput = {
  acceptanceCriteriaHash: Hex;
  amountWei: bigint | number | string;
  dueAt: bigint | number | string;
  gracePeriodSeconds: bigint | number | string;
  reviewPeriodSeconds: bigint | number | string;
};

export type CanonicalAttachmentInput = {
  contentSha256: string;
  contentType: string;
  fileName: string;
  fileSize: bigint | number | string;
};

export type CanonicalListingInput = {
  attachments?: CanonicalAttachmentInput[];
  giwaFeatureRequirements: string[];
  initialDeveloper: Address | null;
  licenseSpdxId: string;
  milestones: CanonicalMilestoneInput[];
  nonce: string;
  repositoryUrl: string;
  selectionDeadline: bigint | number | string;
  sourceType: ListingSourceType;
  sponsor: Address;
  summary: string;
  title: string;
};

export type CanonicalListingV2 = {
  attachments: Array<{
    contentSha256: string;
    contentType: string;
    fileName: string;
    fileSize: string;
  }>;
  giwaFeatureRequirements: string[];
  initialDeveloper: Address | null;
  licenseSpdxId: string;
  milestones: Array<{
    acceptanceCriteriaHash: Hex;
    amountWei: string;
    dueAt: string;
    gracePeriodSeconds: string;
    index: string;
    reviewPeriodSeconds: string;
  }>;
  nonce: string;
  repositoryUrl: string;
  schema: typeof LISTING_SCHEMA_VERSION;
  selectionDeadline: string;
  sourceType: ListingSourceType;
  sponsor: Address;
  summary: string;
  title: string;
};

export type CanonicalAgreementInput = {
  developer: Address;
  listingTermsHash: Hex;
  nonce: string;
  selectedApplicationId: string | null;
  sourceRecordId: string;
  sourceType: ListingSourceType;
  sponsor: Address;
  termsRevision: bigint | number | string;
};

export type CanonicalAgreementV1 = {
  developer: Address;
  listingTermsHash: Hex;
  nonce: string;
  schema: typeof AGREEMENT_SCHEMA_VERSION;
  selectedApplicationId: string | null;
  sourceRecordId: string;
  sourceType: ListingSourceType;
  sponsor: Address;
  termsRevision: string;
};

export type CanonicalDocument<T> = {
  canonicalJson: string;
  hash: Hex;
  value: T;
};

export function createApplicationNonce(): string {
  return crypto.randomUUID().toLowerCase();
}

export function canonicalizeListing(
  input: CanonicalListingInput,
): CanonicalDocument<CanonicalListingV2> {
  assertApplicationNonce(input.nonce, "listing nonce");
  assertSourceType(input.sourceType);

  if (input.milestones.length === 0 || input.milestones.length > 5) {
    throw new Error("A listing must contain between one and five milestones.");
  }

  const sponsor = normalizeAddress(input.sponsor, "sponsor");
  const initialDeveloper =
    input.initialDeveloper === null
      ? null
      : normalizeAddress(input.initialDeveloper, "initial developer");

  if (
    initialDeveloper !== null &&
    initialDeveloper.toLowerCase() === sponsor.toLowerCase()
  ) {
    throw new Error("Sponsor and developer must be different addresses.");
  }

  if (
    input.sourceType === "direct_offer" &&
    initialDeveloper === null
  ) {
    throw new Error("A direct offer must identify its initial developer.");
  }
  if (input.sourceType === "open_rfp" && initialDeveloper !== null) {
    throw new Error("An Open RFP must be unassigned when it is listed.");
  }

  const selectionDeadline = normalizeUint(
    input.selectionDeadline,
    "selection deadline",
    { allowZero: false },
  );

  let previousDueAt = BigInt(selectionDeadline);
  const milestones = input.milestones.map((milestone, index) => {
    const amountWei = normalizeUint(milestone.amountWei, "milestone amount", {
      allowZero: false,
    });
    const dueAt = normalizeUint(milestone.dueAt, "milestone due time", {
      allowZero: false,
    });
    const dueAtValue = BigInt(dueAt);
    if (dueAtValue <= previousDueAt) {
      throw new Error("Milestone due times must be strictly increasing.");
    }
    previousDueAt = dueAtValue;

    return {
      acceptanceCriteriaHash: normalizeBytes32(
        milestone.acceptanceCriteriaHash,
        "acceptance criteria hash",
      ),
      amountWei,
      dueAt,
      gracePeriodSeconds: normalizeUint(
        milestone.gracePeriodSeconds,
        "grace period",
      ),
      index: String(index),
      reviewPeriodSeconds: normalizeUint(
        milestone.reviewPeriodSeconds,
        "review period",
        { allowZero: false },
      ),
    };
  });

  const value: CanonicalListingV2 = {
    attachments: normalizeAttachments(input.attachments ?? []),
    giwaFeatureRequirements: normalizeUniqueStringSet(
      input.giwaFeatureRequirements,
      "GIWA feature requirement",
    ),
    initialDeveloper,
    licenseSpdxId: normalizeText(input.licenseSpdxId, "license SPDX ID", 80),
    milestones,
    nonce: input.nonce,
    repositoryUrl: normalizeRepositoryUrl(input.repositoryUrl),
    schema: LISTING_SCHEMA_VERSION,
    selectionDeadline,
    sourceType: input.sourceType,
    sponsor,
    summary: normalizeText(input.summary, "summary", 4_000),
    title: normalizeText(input.title, "title", 200),
  };

  return toCanonicalDocument(value);
}

function normalizeAttachments(attachments: CanonicalAttachmentInput[]) {
  if (attachments.length > 5) {
    throw new Error("A listing can bind at most five attachments.");
  }

  const normalized = attachments.map((attachment) => {
    const fileName = normalizeText(
      attachment.fileName,
      "attachment file name",
      255,
    );
    if (fileName.includes("/") || fileName.includes("\\")) {
      throw new Error("Attachment file names cannot contain path separators.");
    }

    const contentSha256 = attachment.contentSha256.toLowerCase();
    if (!SHA256_PATTERN.test(contentSha256)) {
      throw new Error("Attachment SHA-256 must be 64 lowercase hex characters.");
    }
    if (!ALLOWED_ATTACHMENT_TYPES.has(attachment.contentType)) {
      throw new Error("Attachment content type is not supported.");
    }

    const fileSize = normalizeUint(attachment.fileSize, "attachment file size", {
      allowZero: false,
    });
    if (BigInt(fileSize) > 20n * 1024n * 1024n) {
      throw new Error("Attachment file size exceeds 20MB.");
    }

    return {
      contentSha256,
      contentType: attachment.contentType,
      fileName,
      fileSize,
    };
  });

  const uniqueHashes = new Set(normalized.map(({ contentSha256 }) => contentSha256));
  if (uniqueHashes.size !== normalized.length) {
    throw new Error("A listing cannot bind the same attachment twice.");
  }

  return normalized.sort((left, right) => {
    if (left.contentSha256 !== right.contentSha256) {
      return left.contentSha256 < right.contentSha256 ? -1 : 1;
    }
    return left.fileName < right.fileName
      ? -1
      : left.fileName > right.fileName
        ? 1
        : 0;
  });
}

export function canonicalizeAgreement(
  input: CanonicalAgreementInput,
): CanonicalDocument<CanonicalAgreementV1> {
  assertApplicationNonce(input.nonce, "agreement nonce");
  assertApplicationNonce(input.sourceRecordId, "source record ID");
  assertSourceType(input.sourceType);

  if (input.selectedApplicationId !== null) {
    assertApplicationNonce(
      input.selectedApplicationId,
      "selected application ID",
    );
  }
  if (
    input.sourceType === "open_rfp" &&
    input.selectedApplicationId === null
  ) {
    throw new Error("An Open RFP agreement must identify its application.");
  }
  if (
    input.sourceType === "direct_offer" &&
    input.selectedApplicationId !== null
  ) {
    throw new Error("A direct offer cannot identify an Open RFP application.");
  }

  const sponsor = normalizeAddress(input.sponsor, "sponsor");
  const developer = normalizeAddress(input.developer, "developer");
  if (developer.toLowerCase() === sponsor.toLowerCase()) {
    throw new Error("Sponsor and developer must be different addresses.");
  }

  const value: CanonicalAgreementV1 = {
    developer,
    listingTermsHash: normalizeBytes32(
      input.listingTermsHash,
      "listing terms hash",
    ),
    nonce: input.nonce,
    schema: AGREEMENT_SCHEMA_VERSION,
    selectedApplicationId: input.selectedApplicationId,
    sourceRecordId: input.sourceRecordId,
    sourceType: input.sourceType,
    sponsor,
    termsRevision: normalizeUint(input.termsRevision, "terms revision", {
      allowZero: false,
    }),
  };

  return toCanonicalDocument(value);
}

export function canonicalJsonStringify(value: unknown): string {
  return serializeCanonicalJson(value, new Set<object>());
}

export function hashCanonicalJson(canonicalJson: string): Hex {
  return keccak256(stringToHex(canonicalJson));
}

export function assertApplicationNonce(
  value: string,
  label = "application nonce",
): asserts value is string {
  if (!UUID_V4_PATTERN.test(value)) {
    throw new Error(`${label} must be a lowercase UUID v4.`);
  }
}

function toCanonicalDocument<T>(value: T): CanonicalDocument<T> {
  const canonicalJson = canonicalJsonStringify(value);
  return {
    canonicalJson,
    hash: hashCanonicalJson(canonicalJson),
    value,
  };
}

function serializeCanonicalJson(
  value: unknown,
  seen: Set<object>,
): string {
  if (
    value === null ||
    typeof value === "boolean" ||
    typeof value === "string"
  ) {
    return JSON.stringify(value);
  }

  if (typeof value === "number") {
    if (!Number.isFinite(value) || !Number.isSafeInteger(value)) {
      throw new Error("Canonical JSON numbers must be finite safe integers.");
    }
    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    if (seen.has(value)) {
      throw new Error("Canonical JSON cannot contain circular references.");
    }
    seen.add(value);
    const serialized = `[${value
      .map((item) => serializeCanonicalJson(item, seen))
      .join(",")}]`;
    seen.delete(value);
    return serialized;
  }

  if (typeof value === "object") {
    if (seen.has(value)) {
      throw new Error("Canonical JSON cannot contain circular references.");
    }
    seen.add(value);
    const record = value as Record<string, unknown>;
    const serialized = `{${Object.keys(record)
      .sort()
      .map((key) => {
        const item = record[key];
        if (item === undefined) {
          throw new Error("Canonical JSON cannot contain undefined values.");
        }
        return `${JSON.stringify(key)}:${serializeCanonicalJson(item, seen)}`;
      })
      .join(",")}}`;
    seen.delete(value);
    return serialized;
  }

  throw new Error(`Unsupported canonical JSON value: ${typeof value}.`);
}

function normalizeText(value: string, label: string, maxLength: number) {
  const normalized = value.normalize("NFC").replace(/\r\n?/g, "\n").trim();
  if (
    normalized.length === 0 ||
    normalized.length > maxLength ||
    CONTROL_CHARACTER_PATTERN.test(normalized)
  ) {
    throw new Error(
      `${label} is empty, too long, or contains control characters.`,
    );
  }
  return normalized;
}

function normalizeUniqueStringSet(values: string[], label: string) {
  const normalized = values.map((value) => normalizeText(value, label, 120));
  const unique = [...new Set(normalized)];
  return unique.sort((left, right) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
}

function normalizeAddress(value: string, label: string): Address {
  if (!isAddress(value, { strict: false })) {
    throw new Error(`${label} must be a valid EVM address.`);
  }
  return getAddress(value);
}

function normalizeBytes32(value: string, label: string): Hex {
  const normalized = value.toLowerCase();
  if (!BYTES32_PATTERN.test(normalized) || /^0x0{64}$/.test(normalized)) {
    throw new Error(`${label} must be a non-zero bytes32 value.`);
  }
  return normalized as Hex;
}

function normalizeUint(
  value: bigint | number | string,
  label: string,
  options: { allowZero?: boolean } = {},
) {
  const serialized =
    typeof value === "bigint"
      ? value.toString()
      : typeof value === "number"
        ? Number.isSafeInteger(value)
          ? String(value)
          : ""
        : value;

  if (
    !DECIMAL_PATTERN.test(serialized) ||
    (!options.allowZero && serialized === "0")
  ) {
    throw new Error(`${label} must be a canonical unsigned integer.`);
  }
  return serialized;
}

function normalizeRepositoryUrl(value: string) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Repository URL must be a valid URL.");
  }

  if (
    url.protocol !== "https:" ||
    url.hostname.toLowerCase() !== "github.com" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error("Repository URL must be a public HTTPS GitHub URL.");
  }

  const segments = url.pathname.split("/").filter(Boolean);
  if (segments.length !== 2) {
    throw new Error("Repository URL must identify one GitHub repository.");
  }

  return `https://github.com/${segments[0]}/${segments[1].replace(/\.git$/, "")}`;
}

function assertSourceType(value: string): asserts value is ListingSourceType {
  if (value !== "direct_offer" && value !== "open_rfp") {
    throw new Error("Unsupported listing source type.");
  }
}
