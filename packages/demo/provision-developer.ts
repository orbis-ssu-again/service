import "server-only";

import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { getGiwaRuntimeConfig } from "@/packages/blockchain/config";

/**
 * Brings a freshly signed-in wallet to the state a developer normally reaches
 * after GitHub OAuth, an evaluation run, an administrator's eligibility review,
 * a Dojang read and a publication request.
 *
 * Every row written here is one a real run would have written. The point is not
 * to fake a different shape of data -- the public listing, the score, the
 * eligibility snapshot all have to satisfy the same constraints, and
 * developer_listings_publication_evidence_check will reject the insert if any
 * piece of evidence is missing. It is the *acquisition* of that evidence that is
 * skipped, not its structure.
 *
 * Idempotent: a judge who signs out and back in gets the same rows, not a second
 * set.
 */

const DEMO_POLICY_FALLBACK_DAYS = 365;

function demoCommitSha(seed: string) {
  // project_submissions.commit_sha is CHECK'd against ^[0-9a-f]{40}...$
  let hash = 0;
  for (const char of seed) {
    hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  }
  return hash.toString(16).padStart(8, "0").repeat(5).slice(0, 40);
}

/**
 * github_accounts.github_user_id and github_repositories.github_repository_id
 * are bigint. A negative value is one GitHub will never issue, so a demo row
 * cannot collide with a real account or be mistaken for one.
 */
function demoGitHubId(seed: string) {
  let hash = 0;
  for (const char of seed) {
    hash = (hash * 131 + char.charCodeAt(0)) >>> 0;
  }
  return -(hash + 1);
}

function demoScore(seed: string) {
  let hash = 0;
  for (const char of seed) {
    hash = (hash * 17 + char.charCodeAt(0)) >>> 0;
  }
  // Keep it plausible rather than perfect; a 100 reads as fake.
  return 78 + (hash % 15);
}

export type DemoDeveloperResult = {
  developerId: string;
  listingId: string | null;
  overallScore: number;
};

export async function provisionDemoDeveloper(input: {
  userId: string;
  walletAddress: string;
  displayName: string;
}): Promise<DemoDeveloperResult> {
  const admin = createSupabaseAdminClient();
  const config = getGiwaRuntimeConfig();
  const now = new Date();
  const nowIso = now.toISOString();
  const handle = `gidan-demo-${input.userId.slice(0, 8)}`;
  const githubId = demoGitHubId(input.userId);
  const address = input.walletAddress.toLowerCase();

  const { data: developer, error: developerError } = await admin
    .from("developers")
    .upsert(
      {
        user_id: input.userId,
        display_name: input.displayName,
        bio: "GIDAN 데모 계정입니다. GitHub 기여 분석과 자격 검토가 자동으로 완료된 상태입니다.",
        skills: ["TypeScript", "Solidity", "PostgreSQL"],
      },
      { onConflict: "user_id" },
    )
    .select("id, display_name")
    .single();
  if (developerError || !developer) {
    throw new Error(
      `데모 개발자 프로필을 만들지 못했습니다: ${developerError?.message}`,
    );
  }

  await admin.from("users").update({ role: "developer" }).eq("id", input.userId)
    .eq("role", "unassigned");

  // --- identity: GitHub link and a wallet the product treats as verified -----
  const { data: githubAccount } = await admin
    .from("github_accounts")
    .upsert(
      {
        user_id: input.userId,
        github_user_id: githubId,
        github_username: handle,
        profile_url: `https://github.com/${handle}`,
        avatar_url: null,
      },
      { onConflict: "user_id" },
    )
    .select("id, github_username, avatar_url")
    .single();

  // Not an upsert: the unique constraints here are (chain_namespace, address)
  // and a partial "one primary per user" index, neither of which is a usable
  // onConflict target for this payload.
  const { data: existingWallet } = await admin
    .from("wallets")
    .select("id")
    .eq("user_id", input.userId)
    .eq("is_primary", true)
    .maybeSingle();

  let wallet = existingWallet ?? null;
  if (wallet) {
    await admin
      .from("wallets")
      .update({ address, verified_at: nowIso, siwe_chain_id: config.chainId })
      .eq("id", wallet.id);
  } else {
    const { data: created } = await admin
      .from("wallets")
      .insert({
        user_id: input.userId,
        address,
        verified_at: nowIso,
        is_primary: true,
        siwe_chain_id: config.chainId,
      })
      .select("id")
      .single();
    wallet = created ?? null;
  }

  if (wallet) {
    // publish_developer_listing requires a snapshot checked within 10 minutes,
    // so this is refreshed on every visit rather than inserted once.
    await admin.from("wallet_verification_snapshots").insert({
      wallet_id: wallet.id,
      chain_id: config.chainId,
      verifier_address: config.dojangVerifierAddress.toLowerCase(),
      attester_id: config.dojangAttesterId.toLowerCase(),
      assurance_label: config.dojangAssurance,
      is_verified: true,
      observed_block_number: 0,
      checked_at: nowIso,
    });
  }

  // --- eligibility: the administrator review, pre-approved -------------------
  const { data: policy } = await admin
    .from("eligibility_policies")
    .select("id")
    .eq("is_active", true)
    .maybeSingle();

  const eligibleUntil = new Date(
    now.getTime() + DEMO_POLICY_FALLBACK_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();

  const { data: existingEligibility } = await admin
    .from("developer_eligibility")
    .select("id")
    .eq("developer_id", developer.id)
    .eq("status", "verified")
    .gt("eligible_until", nowIso)
    .maybeSingle();

  let eligibilityId = existingEligibility?.id ?? null;
  if (!eligibilityId && policy) {
    const { data: eligibility } = await admin
      .from("developer_eligibility")
      .insert({
        developer_id: developer.id,
        policy_id: policy.id,
        eligibility_kind: "student",
        university_name: "GIDAN 데모 대학교",
        status: "verified",
        verified_at: nowIso,
        eligible_until: eligibleUntil,
      })
      .select("id")
      .single();
    eligibilityId = eligibility?.id ?? null;
  }

  // --- evidence: repository, submission and a completed evaluation -----------
  const { data: repository } = await admin
    .from("github_repositories")
    .upsert(
      {
        user_id: input.userId,
        github_repository_id: githubId,
        full_name: `${handle}/giwa-observability-toolkit`,
        repository_url: `https://github.com/${handle}/giwa-observability-toolkit`,
        default_branch: "main",
        visibility: "public",
      },
      { onConflict: "user_id,github_repository_id" },
    )
    .select("id, full_name, repository_url")
    .single();

  const overallScore = demoScore(input.userId);
  let listingId: string | null = null;

  if (repository && githubAccount) {
    const commitSha = demoCommitSha(input.userId);
    // Uniqueness here lives in a PARTIAL index (portfolio rows only), which
    // PostgREST cannot express as an onConflict target, so read first.
    const { data: existingSubmission } = await admin
      .from("project_submissions")
      .select("id")
      .eq("developer_id", developer.id)
      .eq("github_repository_id", repository.id)
      .eq("commit_sha", commitSha)
      .is("private_offer_milestone_id", null)
      .is("milestone_submission_id", null)
      .maybeSingle();

    let submission = existingSubmission ?? null;
    if (!submission) {
      const { data: created } = await admin
        .from("project_submissions")
        .insert({
          developer_id: developer.id,
          github_repository_id: repository.id,
          commit_sha: commitSha,
          status: "completed",
          submitted_at: nowIso,
          evaluation_completed_at: nowIso,
          private_offer_milestone_id: null,
          milestone_submission_id: null,
        })
        .select("id")
        .single();
      submission = created ?? null;
    }

    if (submission) {
      const { data: job } = await admin
        .from("evaluation_jobs")
        .select("id")
        .eq("submission_id", submission.id)
        .eq("status", "succeeded")
        .maybeSingle();

      let jobId = job?.id ?? null;
      if (!jobId) {
        const { data: created } = await admin
          .from("evaluation_jobs")
          .insert({
            submission_id: submission.id,
            status: "succeeded",
            provider: "demo",
            model: "gidan-demo-evaluator",
            prompt_version: "demo-1",
            queued_at: nowIso,
            started_at: nowIso,
            completed_at: nowIso,
          })
          .select("id")
          .single();
        jobId = created?.id ?? null;
      }

      let resultId: string | null = null;
      if (jobId) {
        const { data: existingResult } = await admin
          .from("evaluation_results")
          .select("id")
          .eq("evaluation_job_id", jobId)
          .maybeSingle();
        resultId = existingResult?.id ?? null;
        if (!resultId) {
          const { data: created } = await admin
            .from("evaluation_results")
            .insert({
              evaluation_job_id: jobId,
              overall_score: overallScore,
              code_quality_score: overallScore - 2,
              completeness_score: overallScore - 1,
              documentation_score: overallScore - 5,
              testing_score: overallScore - 3,
              activity_reliability_score: overallScore + 1,
              summary:
                "관측성 도구의 수집 파이프라인을 재설계해 장애 감지 시간을 줄였고, 변경마다 회귀 테스트를 추가했습니다. 리뷰 지적 사항이 후속 커밋에 반영된 기록이 남아 있습니다.",
              strengths: [
                "요구사항과 변경 코드의 연결이 커밋 단위로 추적 가능",
                "실패 경로에 대한 테스트가 함께 추가됨",
              ],
              risks: ["의존성 업그레이드 영향 범위가 문서화되지 않음"],
            })
            .select("id")
            .single();
          resultId = created?.id ?? null;
        }
      }

      // --- public listing: what the direct-offer picker reads --------------
      if (resultId && eligibilityId && wallet) {
        const { data: snapshot } = await admin
          .from("wallet_verification_snapshots")
          .select("id")
          .eq("wallet_id", wallet.id)
          .order("checked_at", { ascending: false })
          .limit(1)
          .maybeSingle();

        if (snapshot) {
          const { data: listing } = await admin
            .from("developer_listings")
            .upsert(
              {
                developer_id: developer.id,
                submission_id: submission.id,
                status: "published",
                headline: "GIWA 관측성 도구 기여 · 단계별 후원 준비 완료",
                developer_display_name: developer.display_name,
                github_username: githubAccount.github_username,
                github_avatar_url: githubAccount.avatar_url,
                repository_full_name: repository.full_name,
                repository_url: repository.repository_url,
                commit_sha: commitSha,
                skills: ["TypeScript", "Solidity", "PostgreSQL"],
                overall_score: overallScore,
                evaluation_summary:
                  "수집 파이프라인 재설계와 회귀 테스트 추가가 커밋 단위로 확인됩니다.",
                published_at: nowIso,
                public_consent_at: nowIso,
                published_fields: [
                  "display_name",
                  "github_username",
                  "repository",
                  "commit_sha",
                  "skills",
                  "evaluation",
                  "wallet_address",
                  "dojang_assurance",
                ],
                eligibility_snapshot_id: eligibilityId,
                wallet_verification_snapshot_id: snapshot.id,
                evaluation_result_id: resultId,
                evaluated_at: nowIso,
                evaluation_model: "gidan-demo-evaluator",
                evaluation_prompt_version: "demo-1",
                wallet_address: address,
                dojang_assurance_label: config.dojangAssurance,
              },
              { onConflict: "developer_id" },
            )
            .select("id")
            .single();
          listingId = listing?.id ?? null;
        }
      }
    }
  }

  return { developerId: developer.id, listingId, overallScore };
}
