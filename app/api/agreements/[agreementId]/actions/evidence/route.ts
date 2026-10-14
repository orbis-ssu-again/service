import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  createGiwaPublicClient,
  getGiwaRuntimeConfig,
} from "@/packages/blockchain/config";
import { prepareAndStoreAgreementAction } from "@/packages/blockchain/agreement-action-service";
import {
  canonicalJsonStringify,
  hashCanonicalJson,
} from "@/packages/domain/canonical-agreement";

export const runtime = "nodejs";

type RouteContext = {
  params: Promise<{ agreementId: string }>;
};

type EvidenceBody = {
  action?: unknown;
  milestoneIndex?: unknown;
  repositoryUrl?: unknown;
  commitSha?: unknown;
  pullRequestUrl?: unknown;
  testEvidence?: unknown;
  documentationUrl?: unknown;
  evaluationRequested?: unknown;
  reason?: unknown;
  submissionId?: unknown;
  statement?: unknown;
  reasonCode?: unknown;
};

export async function POST(
  request: NextRequest,
  context: RouteContext,
) {
  if (Number(request.headers.get("content-length") ?? 0) > 32_768) {
    return NextResponse.json(
      { error: "증거 요청 본문이 너무 큽니다." },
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

  let body: EvidenceBody;
  try {
    body = (await request.json()) as EvidenceBody;
  } catch {
    return NextResponse.json(
      { error: "올바른 JSON 요청이 아닙니다." },
      { status: 400 },
    );
  }
  if (
    !["submit_milestone", "request_revision", "open_dispute"].includes(
      String(body.action),
    ) ||
    !Number.isSafeInteger(body.milestoneIndex) ||
    Number(body.milestoneIndex) < 0 ||
    Number(body.milestoneIndex) > 4
  ) {
    return NextResponse.json(
      { error: "올바른 증거 동작과 마일스톤이 필요합니다." },
      { status: 400 },
    );
  }

  const { agreementId } = await context.params;
  const milestoneIndex = Number(body.milestoneIndex);
  const admin = createSupabaseAdminClient();
  let createdSourceRecord:
    | {
        id: string;
        table: "milestone_submissions" | "revision_requests" | "disputes";
      }
    | null = null;

  try {
    const { data: agreement } = await admin
      .from("agreements")
      .select("id, state, sponsor_id, developer_id")
      .eq("id", agreementId)
      .maybeSingle();
    if (!agreement || agreement.state !== "active") {
      throw new Error("진행 중인 agreement를 찾지 못했습니다.");
    }
    const [{ data: sponsor }, { data: developer }, { data: milestone }] =
      await Promise.all([
        admin
          .from("sponsors")
          .select("id, user_id")
          .eq("id", agreement.sponsor_id)
          .maybeSingle(),
        agreement.developer_id
          ? admin
              .from("developers")
              .select("id, user_id")
              .eq("id", agreement.developer_id)
              .maybeSingle()
          : Promise.resolve({ data: null }),
        admin
          .from("agreement_milestones")
          .select("id, state")
          .eq("agreement_id", agreement.id)
          .eq("milestone_index", milestoneIndex)
          .maybeSingle(),
      ]);
    if (!milestone) {
      throw new Error("마일스톤을 찾지 못했습니다.");
    }
    const role =
      sponsor?.user_id === user.id
        ? "sponsor"
        : developer?.user_id === user.id
          ? "developer"
          : null;
    if (!role) {
      throw new Error("agreement 당사자만 증거를 등록할 수 있습니다.");
    }

    const action = String(body.action);
    let sourceRecordId: string;
    if (action === "submit_milestone") {
      if (
        role !== "developer" ||
        !["pending", "revision_requested"].includes(milestone.state)
      ) {
        throw new Error("현재 개발자가 제출할 수 없는 상태입니다.");
      }
      const repositoryUrl = githubUrl(
        body.repositoryUrl,
        "GitHub 저장소 URL",
      );
      const commitSha = text(body.commitSha, 64, "commit SHA").toLowerCase();
      if (!/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(commitSha)) {
        throw new Error("정확한 40자 또는 64자 commit SHA가 필요합니다.");
      }
      const pullRequestUrl = optionalUrl(
        body.pullRequestUrl,
        "Pull Request URL",
        "github.com",
      );
      const documentationUrl = optionalUrl(
        body.documentationUrl,
        "문서 URL",
      );
      const testEvidence = optionalText(
        body.testEvidence,
        8_000,
        "테스트 근거",
      );
      const evaluationRequested = body.evaluationRequested === true;
      let githubRepositoryId: string | null = null;
      if (evaluationRequested) {
        const { data: repository } = await admin
          .from("github_repositories")
          .select("id")
          .eq("user_id", developer?.user_id)
          .eq("repository_url", repositoryUrl.replace(/\/$/, ""))
          .eq("visibility", "public")
          .maybeSingle();
        if (!repository) {
          throw new Error(
            "AI 평가를 요청하려면 먼저 연결된 GitHub 공개 저장소를 선택해 주세요.",
          );
        }
        githubRepositoryId = repository.id;
      }
      const { data: previous } = await admin
        .from("milestone_submissions")
        .select("submission_number")
        .eq("agreement_milestone_id", milestone.id)
        .order("submission_number", { ascending: false })
        .limit(1);
      const submissionNumber =
        Number(previous?.[0]?.submission_number ?? 0) + 1;
      const canonicalEvidence = {
        agreementId,
        commitSha,
        documentationUrl,
        milestoneIndex,
        nonce: crypto.randomUUID(),
        pullRequestUrl,
        repositoryUrl,
        schema: "gidan.milestone-evidence.v1",
        submissionNumber,
        testEvidence,
      };
      const evidenceHash = hashCanonicalJson(
        canonicalJsonStringify(canonicalEvidence),
      );
      const { data, error } = await admin
        .from("milestone_submissions")
        .insert({
          agreement_milestone_id: milestone.id,
          developer_id: developer?.id,
          submission_number: submissionNumber,
          repository_url: repositoryUrl,
          commit_sha: commitSha,
          pull_request_url: pullRequestUrl,
          test_evidence: testEvidence,
          documentation_url: documentationUrl,
          canonical_evidence: canonicalEvidence,
          evidence_hash: evidenceHash,
          evaluation_requested: evaluationRequested,
          github_repository_id: githubRepositoryId,
          chain_transaction_id: null,
        })
        .select("id")
        .single();
      if (error || !data) {
        throw new Error("마일스톤 증거를 저장하지 못했습니다.");
      }
      sourceRecordId = data.id;
      createdSourceRecord = {
        id: data.id,
        table: "milestone_submissions",
      };
    } else if (action === "request_revision") {
      if (role !== "sponsor" || milestone.state !== "submitted") {
        throw new Error("현재 후원사가 수정 요청할 수 없는 상태입니다.");
      }
      const reason = text(body.reason, 10_000, "수정 요청 사유");
      const submissionId =
        typeof body.submissionId === "string" &&
        body.submissionId.length > 0
          ? body.submissionId
          : null;
      if (submissionId) {
        const { data: submission } = await admin
          .from("milestone_submissions")
          .select("id")
          .eq("id", submissionId)
          .eq("agreement_milestone_id", milestone.id)
          .maybeSingle();
        if (!submission) {
          throw new Error("수정 대상 제출 기록을 찾지 못했습니다.");
        }
      }
      const canonicalReason = {
        agreementId,
        milestoneIndex,
        nonce: crypto.randomUUID(),
        reason,
        schema: "gidan.revision-reason.v1",
        submissionId,
      };
      const { data, error } = await admin
        .from("revision_requests")
        .insert({
          agreement_milestone_id: milestone.id,
          sponsor_id: sponsor?.id,
          submission_id: submissionId,
          reason,
          reason_hash: hashCanonicalJson(
            canonicalJsonStringify(canonicalReason),
          ),
          chain_transaction_id: null,
        })
        .select("id")
        .single();
      if (error || !data) {
        throw new Error("수정 요청 근거를 저장하지 못했습니다.");
      }
      sourceRecordId = data.id;
      createdSourceRecord = {
        id: data.id,
        table: "revision_requests",
      };
    } else {
      if (
        !["pending", "submitted", "revision_requested"].includes(
          milestone.state,
        )
      ) {
        throw new Error("현재 분쟁을 제기할 수 없는 상태입니다.");
      }
      const statement = text(body.statement, 20_000, "분쟁 진술");
      const reasonCode = Number(body.reasonCode);
      if (
        !Number.isSafeInteger(reasonCode) ||
        reasonCode < 1 ||
        reasonCode > 255
      ) {
        throw new Error("분쟁 사유 코드는 1에서 255 사이여야 합니다.");
      }
      const canonicalEvidence = {
        agreementId,
        milestoneIndex,
        nonce: crypto.randomUUID(),
        openerRole: role,
        reasonCode,
        schema: "gidan.dispute-evidence.v1",
        statement,
      };
      const { data, error } = await admin
        .from("disputes")
        .insert({
          agreement_milestone_id: milestone.id,
          opened_by_user_id: user.id,
          opener_role: role,
          reason_code: reasonCode,
          statement,
          evidence_hash: hashCanonicalJson(
            canonicalJsonStringify(canonicalEvidence),
          ),
          opened_chain_transaction_id: null,
        })
        .select("id")
        .single();
      if (error || !data) {
        // 23505 now means a *live* dispute exists. Cancelled attempts no longer
        // occupy the slot -- see 20260730080000_dispute_retry_after_failed_intent.
        throw new Error(
          error?.code === "23505"
            ? "이 마일스톤에는 이미 진행 중인 분쟁이 있습니다."
            : "분쟁 근거를 저장하지 못했습니다.",
        );
      }
      sourceRecordId = data.id;
      createdSourceRecord = {
        id: data.id,
        table: "disputes",
      };
    }

    const config = getGiwaRuntimeConfig();
    const prepared = await prepareAndStoreAgreementAction({
      admin,
      client: createGiwaPublicClient(config),
      userId: user.id,
      agreementId,
      request: {
        action: action as
          | "submit_milestone"
          | "request_revision"
          | "open_dispute",
        milestoneIndex,
        sourceRecordId,
      },
      config,
    });
    return NextResponse.json(
      { ...prepared, sourceRecordId },
      {
        status: 201,
        headers: { "Cache-Control": "no-store" },
      },
    );
  } catch (error) {
    if (createdSourceRecord) {
      await admin
        .from(createdSourceRecord.table)
        .update({ intent_status: "cancelled" })
        .eq("id", createdSourceRecord.id)
        .eq("intent_status", "draft");
    }
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "증거 트랜잭션을 준비하지 못했습니다.",
      },
      { status: 409 },
    );
  }
}

function text(value: unknown, max: number, label: string) {
  if (typeof value !== "string") {
    throw new Error(`${label}이 필요합니다.`);
  }
  const normalized = value.normalize("NFC").replace(/\r\n?/g, "\n").trim();
  if (normalized.length === 0 || normalized.length > max) {
    throw new Error(`${label}의 길이가 올바르지 않습니다.`);
  }
  return normalized;
}

function optionalText(value: unknown, max: number, label: string) {
  if (value === undefined || value === null || value === "") return null;
  return text(value, max, label);
}

function githubUrl(value: unknown, label: string) {
  return requiredUrl(value, label, "github.com");
}

function optionalUrl(
  value: unknown,
  label: string,
  hostname?: string,
) {
  if (value === undefined || value === null || value === "") return null;
  return requiredUrl(value, label, hostname);
}

function requiredUrl(
  value: unknown,
  label: string,
  hostname?: string,
) {
  const raw = text(value, 2_000, label);
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`${label}이 올바른 URL이 아닙니다.`);
  }
  if (
    parsed.protocol !== "https:" ||
    parsed.username ||
    parsed.password ||
    (hostname && parsed.hostname.toLowerCase() !== hostname)
  ) {
    throw new Error(`${label}은 안전한 HTTPS URL이어야 합니다.`);
  }
  return parsed.toString();
}
