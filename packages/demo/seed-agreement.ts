import "server-only";

import { randomUUID } from "node:crypto";
import { keccak256, toHex } from "viem";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getGiwaRuntimeConfig } from "@/packages/blockchain/config";
import { settleDemoAction } from "./settle";

/**
 * Gives a newly provisioned sponsor a funded Open RFP to act on.
 *
 * Without this a judge signing in as a sponsor lands on an empty dashboard and
 * has to fill in a multi-step quest form before anything is demonstrable. The
 * seeded quest is a real one: a challenge, a quest, an agreement and its
 * milestones, funded through settleDemoAction so it reaches
 * 'funded_unassigned' the same way a real deposit would — via a chain_events
 * row and the indexer's own projection.
 *
 * One per sponsor. Re-running returns the existing agreement.
 */

const MILESTONE_AMOUNT_WEI = "100000000000000"; // 0.0001 ETH, small enough to stay demo-shaped

export async function seedDemoAgreement(input: {
  userId: string;
  sponsorId: string;
  sponsorWalletId: string;
}) {
  const admin = createSupabaseAdminClient();
  const config = getGiwaRuntimeConfig();
  const now = new Date();
  const nowIso = now.toISOString();

  const { data: existing } = await admin
    .from("agreements")
    .select("id")
    .eq("sponsor_id", input.sponsorId)
    .eq("source_type", "open_rfp")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (existing) return { agreementId: existing.id, created: false };

  const days = (count: number) =>
    new Date(now.getTime() + count * 24 * 60 * 60 * 1000).toISOString();

  const { data: challenge } = await admin
    .from("challenges")
    .insert({
      sponsor_id: input.sponsorId,
      title: "GIWA 관측성 도구 개선",
      description:
        "수집 파이프라인의 누락과 지연을 빠르게 발견할 수 있도록 상태 추적과 알림을 구축합니다.",
      status: "scheduled",
      start_at: nowIso,
      deadline_at: days(60),
      track: "data",
      primary_language: "TypeScript",
    })
    .select("id")
    .single();
  if (!challenge) throw new Error("데모 챌린지를 만들지 못했습니다.");

  const { data: quest } = await admin
    .from("challenge_quests")
    .insert({
      challenge_id: challenge.id,
      title: "수집 상태 추적과 알림",
      description:
        "파이프라인 상태를 수집하고 이상을 알리는 모듈을 추가합니다.",
      status: "scheduled",
      reward_amount: 0.0002,
      reward_currency: "ETH",
    })
    .select("id")
    .single();
  if (!quest) throw new Error("데모 퀘스트를 만들지 못했습니다.");

  const milestones = [
    {
      order: 1,
      title: "문제 분석과 설계",
      criteria: "현재 파이프라인의 누락 지점을 문서로 정리하고 설계안을 제출합니다.",
      due: days(14),
    },
    {
      order: 2,
      title: "상태 추적과 알림 구현",
      criteria: "상태 수집과 알림을 구현하고 실패 경로 테스트를 추가합니다.",
      due: days(30),
    },
  ];

  await admin.from("challenge_milestones").insert(
    milestones.map((milestone) => ({
      challenge_quest_id: quest.id,
      milestone_order: milestone.order,
      title: milestone.title,
      description: null,
      acceptance_criteria: milestone.criteria,
      amount_atomic: MILESTONE_AMOUNT_WEI,
      due_at: milestone.due,
      status: "pending",
    })),
  );

  const listingNonce = randomUUID();
  const canonicalListing = {
    schema: "gidan.listing.v1",
    title: quest.id,
    nonce: listingNonce,
  };
  const canonicalJson = JSON.stringify(canonicalListing);

  const { data: agreement, error: agreementError } = await admin
    .from("agreements")
    .insert({
      source_type: "open_rfp",
      challenge_quest_id: quest.id,
      sponsor_id: input.sponsorId,
      sponsor_wallet_id: input.sponsorWalletId,
      listing_nonce: listingNonce,
      canonical_listing: canonicalListing,
      canonical_listing_json: canonicalJson,
      listing_terms_hash: keccak256(toHex(canonicalJson)),
      dojang_verifier_address: config.dojangVerifierAddress.toLowerCase(),
      dojang_attester_id: config.dojangAttesterId.toLowerCase(),
      dojang_assurance_label: config.dojangAssurance,
      selection_deadline_at: days(7),
      acceptance_deadline_at: days(5),
      state: "draft",
      // Bound to the deployed escrow so the state authority trigger and the
      // demo settlement below both have something coherent to work with.
      onchain_agreement_id: keccak256(toHex(`gidan-demo:${quest.id}`)),
      contract_id: (
        await admin
          .from("blockchain_contracts")
          .select("id")
          .eq("is_active", true)
          .maybeSingle()
      ).data?.id,
    })
    .select("id")
    .single();
  if (agreementError || !agreement) {
    throw new Error(`데모 계약을 만들지 못했습니다: ${agreementError?.message}`);
  }

  await admin.from("agreement_milestones").insert(
    milestones.map((milestone) => ({
      agreement_id: agreement.id,
      milestone_index: milestone.order - 1,
      title: milestone.title,
      description: null,
      acceptance_criteria: milestone.criteria,
      acceptance_criteria_hash: keccak256(toHex(milestone.criteria)),
      amount_atomic: MILESTONE_AMOUNT_WEI,
      due_at: milestone.due,
      grace_period_seconds: 86_400,
      review_period_seconds: 86_400,
      state: "pending",
    })),
  );

  // funded_at is NOT set here. agreements_check3 requires it to stay null while
  // the state is 'draft' or 'funding_submitted', and applyEventProjection writes
  // state and funded_at together when it projects EscrowCreated -- setting it
  // early violates the constraint before the projection can run.
  await settleDemoAction({
    admin,
    agreementId: agreement.id,
    action: "fund_escrow",
    userId: input.userId,
  });

  return { agreementId: agreement.id, created: true };
}
