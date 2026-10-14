import { NextResponse, type NextRequest } from "next/server";
import { formatUnits, getAddress, parseUnits, type Address } from "viem";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getGiwaRuntimeConfig } from "@/packages/blockchain/config";
import {
  canonicalJsonStringify,
  canonicalizeAgreement,
  canonicalizeListing,
  createApplicationNonce,
  hashCanonicalJson,
  type ListingSourceType,
} from "@/packages/domain/canonical-agreement";

export const runtime = "nodejs";

type MilestoneInput = {
  title?: unknown;
  description?: unknown;
  amountEth?: unknown;
  dueAt?: unknown;
  gracePeriodDays?: unknown;
  reviewPeriodDays?: unknown;
  acceptanceCriteria?: unknown;
};

type CreateAgreementBody = {
  attachments?: unknown;
  sourceType?: unknown;
  developerListingId?: unknown;
  title?: unknown;
  summary?: unknown;
  repositoryUrl?: unknown;
  licenseSpdxId?: unknown;
  giwaFeatureRequirements?: unknown;
  selectionDeadline?: unknown;
  acceptanceDeadline?: unknown;
  milestones?: unknown;
};

type CreatedSource =
  | { sourceType: "direct_offer"; privateOfferId: string }
  | {
      sourceType: "open_rfp";
      challengeId: string;
      challengeQuestId: string;
    };

export async function POST(request: NextRequest) {
  if (Number(request.headers.get("content-length") ?? 0) > 64_000) {
    return NextResponse.json(
      { error: "계약 요청 본문이 너무 큽니다." },
      { status: 413 },
    );
  }
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json(
      { error: "로그인이 필요합니다." },
      { status: 401 },
    );
  }

  let body: CreateAgreementBody;
  try {
    body = (await request.json()) as CreateAgreementBody;
  } catch {
    return NextResponse.json(
      { error: "올바른 JSON 요청이 아닙니다." },
      { status: 400 },
    );
  }

  const admin = createSupabaseAdminClient();
  let createdSource: CreatedSource | null = null;
  try {
    const sourceType = sourceTypeValue(body.sourceType);
    const title = normalizedText(body.title, 160, "제목");
    const summary = normalizedText(body.summary, 4_000, "설명");
    const repositoryUrl = githubRepositoryUrl(body.repositoryUrl);
    const licenseSpdxId = normalizedText(
      body.licenseSpdxId,
      80,
      "SPDX 라이선스",
    );
    const giwaFeatureRequirements = stringArray(
      body.giwaFeatureRequirements,
      10,
      120,
      "GIWA 요구사항",
    );
    const attachments = attachmentInputs(body.attachments);
    if (sourceType !== "direct_offer" && attachments.length > 0) {
      throw new Error("첨부파일은 현재 직접 제안에서만 사용할 수 있습니다.");
    }
    const selectionDeadline = futureTimestamp(
      body.selectionDeadline,
      "선정 마감",
    );
    const acceptanceDeadline =
      sourceType === "direct_offer"
        ? futureTimestamp(body.acceptanceDeadline, "수락 마감")
        : null;
    const nowSeconds = Math.floor(Date.now() / 1000);
    const selectionSeconds = unixSeconds(selectionDeadline);
    if (selectionSeconds > nowSeconds + 90 * 86_400) {
      throw new Error("선정 마감은 90일 이내여야 합니다.");
    }
    if (
      acceptanceDeadline &&
      unixSeconds(acceptanceDeadline) > selectionSeconds
    ) {
      throw new Error("수락 마감은 선정 마감보다 늦을 수 없습니다.");
    }

    const milestones = milestoneInputs(body.milestones, selectionSeconds);
    const totalAmountWei = milestones.reduce(
      (sum, milestone) => sum + milestone.amountWei,
      0n,
    );
    const config = getGiwaRuntimeConfig();
    const [{ data: sponsor }, { data: sponsorWallet }] =
      await Promise.all([
        admin
          .from("sponsors")
          .select("id, user_id, is_verified")
          .eq("user_id", user.id)
          .maybeSingle(),
        admin
          .from("wallets")
          .select("id, address, verified_at")
          .eq("user_id", user.id)
          .eq("is_primary", true)
          .maybeSingle(),
      ]);
    if (!sponsor) {
      throw new Error("후원사 프로필이 필요합니다.");
    }
    if (!sponsor.is_verified) {
      throw new Error("검증이 완료된 후원사만 agreement를 만들 수 있습니다.");
    }
    if (!sponsorWallet?.verified_at) {
      throw new Error("SIWE로 확인된 primary 후원사 지갑이 필요합니다.");
    }
    const sponsorAddress = getAddress(sponsorWallet.address);

    let developer: {
      id: string;
      address: Address;
      walletId: string;
    } | null = null;
    if (sourceType === "direct_offer") {
      const listingId = normalizedIdentifier(
        body.developerListingId,
        "개발자 공개 프로필",
      );
      const { data: listing } = await admin
        .from("developer_listings")
        .select("developer_id, wallet_address, eligibility_snapshot_id")
        .eq("id", listingId)
        .eq("status", "published")
        .maybeSingle();
      if (!listing?.wallet_address) {
        throw new Error("공개된 개발자 프로필을 찾지 못했습니다.");
      }
      const [{ data: wallet }, { data: eligibility }] =
        await Promise.all([
          admin
            .from("wallets")
            .select("id, address, verified_at")
            .eq("user_id", (
              await admin
                .from("developers")
                .select("user_id")
                .eq("id", listing.developer_id)
                .single()
            ).data?.user_id)
            .eq("address", listing.wallet_address)
            .maybeSingle(),
          admin
            .from("developer_eligibility")
            .select("id, status, eligible_until")
            .eq("id", listing.eligibility_snapshot_id)
            .maybeSingle(),
        ]);
      if (
        !wallet?.verified_at ||
        !eligibility ||
        eligibility.status !== "verified" ||
        new Date(eligibility.eligible_until).getTime() <= Date.now()
      ) {
        throw new Error("개발자의 현재 자격 또는 지갑 확인이 만료되었습니다.");
      }
      developer = {
        id: listing.developer_id,
        address: getAddress(wallet.address),
        walletId: wallet.id,
      };
    }

    const listingNonce = createApplicationNonce();
    const canonicalListing = canonicalizeListing({
      attachments,
      giwaFeatureRequirements,
      initialDeveloper: developer?.address ?? null,
      licenseSpdxId,
      milestones: milestones.map((milestone) => ({
        acceptanceCriteriaHash: milestone.acceptanceCriteriaHash,
        amountWei: milestone.amountWei,
        dueAt: milestone.dueAtSeconds,
        gracePeriodSeconds: milestone.gracePeriodSeconds,
        reviewPeriodSeconds: milestone.reviewPeriodSeconds,
      })),
      nonce: listingNonce,
      repositoryUrl,
      selectionDeadline: selectionSeconds,
      sourceType,
      sponsor: sponsorAddress,
      summary,
      title,
    });

    let privateOfferId: string | null = null;
    let challengeQuestId: string | null = null;
    if (sourceType === "direct_offer" && developer) {
      const { data: privateOffer, error } = await admin
        .from("private_offers")
        .insert({
          sponsor_id: sponsor.id,
          developer_id: developer.id,
          title,
          description: summary,
          deliverable: summary,
          acceptance_criteria: milestones
            .map((milestone) => milestone.acceptanceCriteria)
            .join("\n\n"),
          total_amount: formatUnits(totalAmountWei, 18),
          currency: "ETH",
          start_at: selectionDeadline,
          deadline_at: milestones.at(-1)?.dueAt,
          response_deadline_at: acceptanceDeadline,
          status: "funding",
          sponsor_message: summary,
        })
        .select("id")
        .single();
      if (error || !privateOffer) {
        throw new Error("직접 제안 원본을 저장하지 못했습니다.");
      }
      const createdPrivateOfferId = privateOffer.id;
      privateOfferId = createdPrivateOfferId;
      createdSource = {
        sourceType: "direct_offer",
        privateOfferId: createdPrivateOfferId,
      };
      const { error: milestoneError } = await admin
        .from("private_offer_milestones")
        .insert(
          milestones.map((milestone, index) => ({
            private_offer_id: createdPrivateOfferId,
            milestone_order: index + 1,
            title: milestone.title,
            description: milestone.description,
            amount: formatUnits(milestone.amountWei, 18),
            currency: "ETH",
            due_at: milestone.dueAt,
            payment_condition: milestone.acceptanceCriteria,
          })),
        );
      if (milestoneError) {
        throw new Error("직접 제안 마일스톤을 저장하지 못했습니다.");
      }
    } else {
      const { data: challenge, error: challengeError } = await admin
        .from("challenges")
        .insert({
          sponsor_id: sponsor.id,
          title,
          description: summary,
          start_at: new Date().toISOString(),
          deadline_at: selectionDeadline,
          status: "scheduled",
          track: giwaFeatureRequirements.join(", "),
          primary_language: "Open source",
          github_url: repositoryUrl,
        })
        .select("id")
        .single();
      if (challengeError || !challenge) {
        throw new Error("Open RFP 원본을 저장하지 못했습니다.");
      }
      const { data: quest, error: questError } = await admin
        .from("challenge_quests")
        .insert({
          challenge_id: challenge.id,
          title,
          description: summary,
          status: "scheduled",
          reward_amount: formatUnits(totalAmountWei, 18),
          reward_currency: "ETH",
        })
        .select("id")
        .single();
      if (questError || !quest) {
        createdSource = {
          sourceType: "open_rfp",
          challengeId: challenge.id,
          challengeQuestId: "",
        };
        throw new Error("Open RFP 퀘스트를 저장하지 못했습니다.");
      }
      const createdChallengeQuestId = quest.id;
      challengeQuestId = createdChallengeQuestId;
      createdSource = {
        sourceType: "open_rfp",
        challengeId: challenge.id,
        challengeQuestId: createdChallengeQuestId,
      };
      const { error: milestoneError } = await admin
        .from("challenge_milestones")
        .insert(
          milestones.map((milestone, index) => ({
            challenge_quest_id: createdChallengeQuestId,
            title: milestone.title,
            description: milestone.description,
            acceptance_criteria: milestone.acceptanceCriteria,
            amount_atomic: milestone.amountWei.toString(),
            milestone_order: index + 1,
            due_at: milestone.dueAt,
          })),
        );
      if (milestoneError) {
        throw new Error("Open RFP 마일스톤을 저장하지 못했습니다.");
      }
    }

    const sourceRecordId = privateOfferId ?? challengeQuestId;
    if (!sourceRecordId) {
      throw new Error("계약 원본 식별자가 없습니다.");
    }
    const agreementNonce = developer ? createApplicationNonce() : null;
    const canonicalAgreement =
      developer && agreementNonce
        ? canonicalizeAgreement({
            developer: developer.address,
            listingTermsHash: canonicalListing.hash,
            nonce: agreementNonce,
            selectedApplicationId: null,
            sourceRecordId,
            sourceType,
            sponsor: sponsorAddress,
            termsRevision: 1,
          })
        : null;
    const { data: activePolicy } = await admin
      .from("eligibility_policies")
      .select("id")
      .eq("is_active", true)
      .maybeSingle();
    const { data: agreement, error: agreementError } = await admin
      .from("agreements")
      .insert({
        source_type: sourceType,
        private_offer_id: privateOfferId,
        challenge_quest_id: challengeQuestId,
        sponsor_id: sponsor.id,
        developer_id: developer?.id ?? null,
        sponsor_wallet_id: sponsorWallet.id,
        developer_wallet_id: developer?.walletId ?? null,
        listing_nonce: listingNonce,
        canonical_listing: canonicalListing.value,
        canonical_listing_json: canonicalListing.canonicalJson,
        listing_terms_hash: canonicalListing.hash,
        agreement_nonce: agreementNonce,
        canonical_agreement: canonicalAgreement?.value ?? null,
        canonical_agreement_json:
          canonicalAgreement?.canonicalJson ?? null,
        agreement_terms_hash: canonicalAgreement?.hash ?? null,
        eligibility_policy_id: activePolicy?.id ?? null,
        dojang_verifier_address:
          config.dojangVerifierAddress.toLowerCase(),
        dojang_attester_id: config.dojangAttesterId.toLowerCase(),
        dojang_assurance_label: config.dojangAssurance,
        selection_deadline_at: selectionDeadline,
        acceptance_deadline_at: acceptanceDeadline,
        state: "draft",
      })
      .select("id")
      .single();
    if (agreementError || !agreement) {
      throw new Error("공통 agreement를 저장하지 못했습니다.");
    }
    const { error: commonMilestoneError } = await admin
      .from("agreement_milestones")
      .insert(
        milestones.map((milestone, index) => ({
          agreement_id: agreement.id,
          milestone_index: index,
          title: milestone.title,
          description: milestone.description,
          amount_atomic: milestone.amountWei.toString(),
          due_at: milestone.dueAt,
          grace_period_seconds: milestone.gracePeriodSeconds,
          review_period_seconds: milestone.reviewPeriodSeconds,
          acceptance_criteria: milestone.acceptanceCriteria,
          acceptance_criteria_hash: milestone.acceptanceCriteriaHash,
        })),
      );
    if (commonMilestoneError) {
      await admin.from("agreements").delete().eq("id", agreement.id);
      throw new Error("공통 agreement 마일스톤을 저장하지 못했습니다.");
    }

    return NextResponse.json(
      {
        agreementId: agreement.id,
        listingTermsHash: canonicalListing.hash,
        agreementTermsHash: canonicalAgreement?.hash ?? null,
      },
      { status: 201 },
    );
  } catch (error) {
    if (createdSource) {
      if (createdSource.sourceType === "direct_offer") {
        await admin
          .from("private_offers")
          .delete()
          .eq("id", createdSource.privateOfferId);
      } else {
        await admin
          .from("challenges")
          .delete()
          .eq("id", createdSource.challengeId);
      }
    }
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "agreement를 만들지 못했습니다.",
      },
      { status: 409 },
    );
  }
}

function attachmentInputs(value: unknown) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 5) {
    throw new Error("첨부파일은 최대 5개까지 연결할 수 있습니다.");
  }

  return value.map((attachment) => {
    if (!attachment || typeof attachment !== "object") {
      throw new Error("첨부파일 manifest가 올바르지 않습니다.");
    }
    const record = attachment as Record<string, unknown>;
    const fileName = normalizedText(record.fileName, 255, "첨부파일 이름");
    if (fileName.includes("/") || fileName.includes("\\")) {
      throw new Error("첨부파일 이름에 경로 문자를 사용할 수 없습니다.");
    }
    const contentType = normalizedText(
      record.contentType,
      100,
      "첨부파일 형식",
    );
    if (
      ![
        "application/pdf",
        "image/jpeg",
        "image/png",
        "text/plain",
      ].includes(contentType)
    ) {
      throw new Error("지원하지 않는 첨부파일 형식입니다.");
    }
    const contentSha256 = normalizedText(
      record.contentSha256,
      64,
      "첨부파일 SHA-256",
    ).toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(contentSha256)) {
      throw new Error("첨부파일 SHA-256이 올바르지 않습니다.");
    }
    const fileSize = Number(record.fileSize);
    if (
      !Number.isSafeInteger(fileSize) ||
      fileSize <= 0 ||
      fileSize > 20 * 1024 * 1024
    ) {
      throw new Error("첨부파일은 20MB 이하여야 합니다.");
    }

    return {
      contentSha256,
      contentType,
      fileName,
      fileSize,
    };
  });
}

function sourceTypeValue(value: unknown): ListingSourceType {
  if (value !== "direct_offer" && value !== "open_rfp") {
    throw new Error("직접 제안 또는 Open RFP 유형이 필요합니다.");
  }
  return value;
}

function normalizedText(value: unknown, max: number, label: string) {
  if (typeof value !== "string") {
    throw new Error(`${label}이 필요합니다.`);
  }
  const normalized = value.normalize("NFC").replace(/\r\n?/g, "\n").trim();
  if (normalized.length === 0 || normalized.length > max) {
    throw new Error(`${label}의 길이가 올바르지 않습니다.`);
  }
  return normalized;
}

function normalizedIdentifier(value: unknown, label: string) {
  const identifier = normalizedText(value, 100, label);
  if (!/^[0-9a-f-]{36}$/i.test(identifier)) {
    throw new Error(`${label} 식별자가 올바르지 않습니다.`);
  }
  return identifier;
}

function stringArray(
  value: unknown,
  maxItems: number,
  maxLength: number,
  label: string,
) {
  if (!Array.isArray(value) || value.length === 0 || value.length > maxItems) {
    throw new Error(`${label}은 1개 이상 필요합니다.`);
  }
  return value.map((item) => normalizedText(item, maxLength, label));
}

function futureTimestamp(value: unknown, label: string) {
  const textValue = normalizedText(value, 100, label);
  const milliseconds = Date.parse(textValue);
  if (!Number.isFinite(milliseconds) || milliseconds <= Date.now()) {
    throw new Error(`${label}은 현재보다 이후여야 합니다.`);
  }
  return new Date(milliseconds).toISOString();
}

function unixSeconds(value: string) {
  return Math.floor(Date.parse(value) / 1000);
}

function githubRepositoryUrl(value: unknown) {
  const raw = normalizedText(value, 2_000, "GitHub 저장소");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("GitHub 저장소 URL이 올바르지 않습니다.");
  }
  const segments = url.pathname.split("/").filter(Boolean);
  if (
    url.protocol !== "https:" ||
    url.hostname.toLowerCase() !== "github.com" ||
    segments.length !== 2 ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error("공개 GitHub 저장소 URL이 필요합니다.");
  }
  return `https://github.com/${segments[0]}/${segments[1].replace(/\.git$/, "")}`;
}

function milestoneInputs(
  value: unknown,
  selectionSeconds: number,
) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 5) {
    throw new Error("마일스톤은 1개에서 5개까지 필요합니다.");
  }
  let previousDueAt = selectionSeconds;
  const maximumDueAt = Math.floor(Date.now() / 1000) + 365 * 86_400;
  return (value as MilestoneInput[]).map((milestone) => {
    const title = normalizedText(milestone.title, 160, "마일스톤 제목");
    const description =
      typeof milestone.description === "string" &&
      milestone.description.trim()
        ? normalizedText(
            milestone.description,
            4_000,
            "마일스톤 설명",
          )
        : null;
    const amountEth = normalizedText(
      milestone.amountEth,
      100,
      "마일스톤 금액",
    );
    let amountWei: bigint;
    try {
      amountWei = parseUnits(amountEth, 18);
    } catch {
      throw new Error("마일스톤 금액은 18자리 이내 ETH 수량이어야 합니다.");
    }
    if (amountWei <= 0n) {
      throw new Error("마일스톤 금액은 0보다 커야 합니다.");
    }
    const dueAt = futureTimestamp(milestone.dueAt, "마일스톤 기한");
    const dueAtSeconds = unixSeconds(dueAt);
    if (dueAtSeconds <= previousDueAt || dueAtSeconds > maximumDueAt) {
      throw new Error(
        "마일스톤 기한은 앞선 기한보다 늦고 365일 이내여야 합니다.",
      );
    }
    previousDueAt = dueAtSeconds;
    const gracePeriodSeconds =
      boundedDays(milestone.gracePeriodDays, "grace period", true) *
      86_400;
    const reviewPeriodSeconds =
      boundedDays(milestone.reviewPeriodDays, "review period", false) *
      86_400;
    const acceptanceCriteria = normalizedText(
      milestone.acceptanceCriteria,
      4_000,
      "승인 기준",
    );
    const criteriaDocument = canonicalJsonStringify({
      acceptanceCriteria,
      schema: "gidan.acceptance-criteria.v1",
    });
    return {
      title,
      description,
      amountWei,
      dueAt,
      dueAtSeconds,
      gracePeriodSeconds,
      reviewPeriodSeconds,
      acceptanceCriteria,
      acceptanceCriteriaHash: hashCanonicalJson(criteriaDocument),
    };
  });
}

function boundedDays(value: unknown, label: string, allowZero: boolean) {
  const parsed = Number(value);
  if (
    !Number.isSafeInteger(parsed) ||
    parsed < (allowZero ? 0 : 1) ||
    parsed > 30
  ) {
    throw new Error(`${label}는 ${allowZero ? "0" : "1"}~30일이어야 합니다.`);
  }
  return parsed;
}
