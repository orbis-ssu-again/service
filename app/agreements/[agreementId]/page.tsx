import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Fragment } from "react";
import { formatEther, getAddress, isAddress, type Address } from "viem";
import { TestnetNotice } from "@/app/components/TestnetNotice";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  createGiwaPublicClient,
  getGiwaRuntimeConfig,
  GIWA_SEPOLIA_EXPLORER_URL,
} from "@/packages/blockchain/config";
import { gidanEscrowAbi } from "@/packages/blockchain/escrow";
import {
  agreementActionLabel,
  agreementStateLabel,
  disputeStatusLabel,
  evaluationStatusLabel,
  intentStatusLabel,
  milestoneStateLabel,
  nextAction,
  transactionStatusLabel,
} from "@/packages/domain/labels";
import { AgreementActionClient } from "./AgreementActionClient";
import { AgreementEvidenceClient } from "./AgreementEvidenceClient";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{ agreementId: string }>;
};

type AgreementRow = {
  id: string;
  source_type: "direct_offer" | "open_rfp";
  state: string;
  sponsor_id: string;
  developer_id: string | null;
  sponsor_wallet_id: string;
  developer_wallet_id: string | null;
  onchain_agreement_id: string | null;
  canonical_listing: {
    title?: unknown;
    summary?: unknown;
    repositoryUrl?: unknown;
  } | null;
  listing_terms_hash: string;
  agreement_terms_hash: string | null;
  selection_deadline_at: string;
  acceptance_deadline_at: string | null;
  created_at: string;
};

type MilestoneRow = {
  id: string;
  milestone_index: number;
  title: string;
  description: string | null;
  acceptance_criteria: string | null;
  acceptance_criteria_hash: string;
  amount_atomic: string;
  due_at: string;
  grace_period_seconds: number;
  review_period_seconds: number;
  state: string;
  submission_count: number;
};

type TransactionRow = {
  id: string;
  action: string;
  status: string;
  transaction_hash: string | null;
  amount_atomic: string;
  created_at: string;
};

type SubmissionRow = {
  id: string;
  agreement_milestone_id: string;
  submission_number: number;
  repository_url: string;
  commit_sha: string;
  pull_request_url: string | null;
  test_evidence: string | null;
  documentation_url: string | null;
  evidence_hash: string;
  intent_status: string;
  evaluation_requested: boolean;
  submitted_at: string;
};

type RevisionRow = {
  id: string;
  agreement_milestone_id: string;
  submission_id: string | null;
  reason: string;
  reason_hash: string;
  intent_status: string;
  requested_at: string;
};

type DisputeRow = {
  id: string;
  agreement_milestone_id: string;
  opener_role: "sponsor" | "developer";
  reason_code: number;
  statement: string;
  evidence_hash: string;
  intent_status: string;
  status: string;
  developer_amount_atomic: string | null;
  sponsor_refund_atomic: string | null;
  resolution_document_hash: string | null;
  opened_at: string;
  resolved_at: string | null;
};

type EvaluationRow = {
  id: string;
  milestone_submission_id: string;
  status: string;
  evaluation_jobs:
    | Array<{
        id: string;
        status: string;
        model: string;
        prompt_version: string;
        attempt: number;
        // evaluation_results.evaluation_job_id is UNIQUE, so PostgREST embeds
        // this as a single object rather than an array.
        evaluation_results: {
          overall_score: number | string;
          summary: string;
          strengths: unknown;
          risks: unknown;
        } | null;
      }>
    | null;
};

type OnchainRuntime = {
  available: boolean;
  state: string | null;
  currentMilestoneIndex: number | null;
  submittedAt: number | null;
  claimableAmount: bigint | null;
};

const ONCHAIN_AGREEMENT_STATES = [
  "none",
  "funded_unassigned",
  "assigned",
  "active",
  "completed",
  "refundable",
  "refunded",
] as const;

export default async function AgreementPage({ params }: PageProps) {
  const { agreementId } = await params;
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/developer/github");

  // This RLS-protected lookup is the authorization gate. Service-role reads
  // below are used only after the current user is proven to be a party.
  const { data: authorized } = await supabase
    .from("agreements")
    .select("id")
    .eq("id", agreementId)
    .maybeSingle();
  if (!authorized) notFound();

  const admin = createSupabaseAdminClient();
  const { data: agreementData } = await admin
    .from("agreements")
    .select(
      [
        "id",
        "source_type",
        "state",
        "sponsor_id",
        "developer_id",
        "sponsor_wallet_id",
        "developer_wallet_id",
        "onchain_agreement_id",
        "canonical_listing",
        "listing_terms_hash",
        "agreement_terms_hash",
        "selection_deadline_at",
        "acceptance_deadline_at",
        "created_at",
      ].join(", "),
    )
    .eq("id", agreementId)
    .single();
  if (!agreementData) notFound();
  const agreement = agreementData as unknown as AgreementRow;

  const [
    { data: sponsor },
    { data: developer },
    { data: milestoneData },
    { data: transactionData },
  ] = await Promise.all([
    admin
      .from("sponsors")
      .select("user_id, company_name")
      .eq("id", agreement.sponsor_id)
      .single(),
    agreement.developer_id
      ? admin
          .from("developers")
          .select("user_id, display_name")
          .eq("id", agreement.developer_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    admin
      .from("agreement_milestones")
      .select(
        [
          "id",
          "milestone_index",
          "title",
          "description",
          "acceptance_criteria",
          "acceptance_criteria_hash",
          "amount_atomic",
          "due_at",
          "grace_period_seconds",
          "review_period_seconds",
          "state",
          "submission_count",
        ].join(", "),
      )
      .eq("agreement_id", agreement.id)
      .order("milestone_index", { ascending: true }),
    admin
      .from("chain_transactions")
      .select(
        "id, action, status, transaction_hash, amount_atomic, created_at",
      )
      .eq("agreement_id", agreement.id)
      .order("created_at", { ascending: false })
      .limit(30),
  ]);
  const role =
    sponsor?.user_id === user.id
      ? "sponsor"
      : developer?.user_id === user.id
        ? "developer"
        : null;
  if (!role) notFound();

  const milestones = (milestoneData ?? []) as unknown as MilestoneRow[];
  const totalAmount = milestones.reduce(
    (sum, milestone) => sum + BigInt(milestone.amount_atomic),
    0n,
  );
  const currentMilestone =
    milestones.find((milestone) =>
      ["pending", "submitted", "revision_requested", "disputed"].includes(
        milestone.state,
      ),
    ) ?? null;
  const milestoneIds = milestones.map((milestone) => milestone.id);
  const walletId =
    role === "sponsor"
      ? agreement.sponsor_wallet_id
      : agreement.developer_wallet_id;
  const [
    { data: submissionData },
    { data: revisionData },
    { data: disputeData },
    { data: wallet },
  ] = await Promise.all([
    milestoneIds.length
      ? admin
          .from("milestone_submissions")
          .select(
            [
              "id",
              "agreement_milestone_id",
              "submission_number",
              "repository_url",
              "commit_sha",
              "pull_request_url",
              "test_evidence",
              "documentation_url",
              "evidence_hash",
              "intent_status",
              "evaluation_requested",
              "submitted_at",
            ].join(", "),
          )
          .in("agreement_milestone_id", milestoneIds)
          .order("submitted_at", { ascending: false })
      : Promise.resolve({ data: [] }),
    milestoneIds.length
      ? admin
          .from("revision_requests")
          .select(
            "id, agreement_milestone_id, submission_id, reason, reason_hash, intent_status, requested_at",
          )
          .in("agreement_milestone_id", milestoneIds)
          .order("requested_at", { ascending: false })
      : Promise.resolve({ data: [] }),
    milestoneIds.length
      ? admin
          .from("disputes")
          .select(
            [
              "id",
              "agreement_milestone_id",
              "opener_role",
              "reason_code",
              "statement",
              "evidence_hash",
              "intent_status",
              "status",
              "developer_amount_atomic",
              "sponsor_refund_atomic",
              "resolution_document_hash",
              "opened_at",
              "resolved_at",
            ].join(", "),
          )
          .in("agreement_milestone_id", milestoneIds)
          .order("opened_at", { ascending: false })
      : Promise.resolve({ data: [] }),
    walletId
      ? admin
          .from("wallets")
          .select("address")
          .eq("id", walletId)
          .maybeSingle()
      : Promise.resolve({ data: null }),
  ]);
  const submissions = (submissionData ?? []) as unknown as SubmissionRow[];
  const revisions = (revisionData ?? []) as RevisionRow[];
  const disputes = (disputeData ?? []) as unknown as DisputeRow[];
  const submissionIds = submissions.map((submission) => submission.id);
  const { data: evaluationData, error: evaluationError } = submissionIds.length
    ? await admin
        .from("project_submissions")
        .select(
          [
            "id",
            "milestone_submission_id",
            "status",
            "evaluation_jobs(id, status, model, prompt_version, attempt, evaluation_results(overall_score, summary, strengths, risks))",
          ].join(", "),
        )
        .in("milestone_submission_id", submissionIds)
        .order("attempt", {
          referencedTable: "evaluation_jobs",
          ascending: true,
        })
    : { data: [], error: null };
  if (evaluationError) {
    console.error(
      "[agreement-detail] failed to load milestone evaluations",
      evaluationError,
    );
  }
  const evaluations = (evaluationData ?? []) as unknown as EvaluationRow[];
  const onchain = await readOnchainRuntime({
    agreementId: agreement.onchain_agreement_id,
    currentMilestoneIndex: currentMilestone?.milestone_index ?? null,
    walletAddress: wallet?.address ?? null,
  });
  const latestConfirmedSubmission =
    currentMilestone === null
      ? null
      : submissions.find(
          (submission) =>
            submission.agreement_milestone_id === currentMilestone.id &&
            submission.intent_status === "confirmed",
        ) ?? null;
  const now = await currentTimestamp();
  const actions = availableActions(
    role,
    agreement,
    currentMilestone,
    latestConfirmedSubmission,
    onchain,
    now,
    totalAmount,
  );
  const canSubmit =
    role === "developer" &&
    agreement.state === "active" &&
    Boolean(
      currentMilestone &&
        ["pending", "revision_requested"].includes(
          currentMilestone.state,
        ),
    );
  const reviewDeadline =
    onchain.submittedAt && currentMilestone
      ? (onchain.submittedAt + currentMilestone.review_period_seconds) *
        1_000
      : null;
  const canRequestRevision =
    role === "sponsor" &&
    agreement.state === "active" &&
    currentMilestone?.state === "submitted" &&
    Boolean(latestConfirmedSubmission) &&
    (reviewDeadline === null || now <= reviewDeadline);
  const canDispute = canOpenDispute(
    role,
    agreement,
    currentMilestone,
    reviewDeadline,
    now,
  );
  // The claim button only exists once the review period has run out, so the wait
  // before that has to be said somewhere -- otherwise the developer sees nothing
  // at all between submitting and the deadline.
  const reviewTimeoutPendingAt =
    role === "developer" &&
    agreement.state === "active" &&
    currentMilestone?.state === "submitted" &&
    latestConfirmedSubmission &&
    reviewDeadline !== null &&
    now <= reviewDeadline
      ? new Date(reviewDeadline).toISOString()
      : null;
  const listingTitle =
    typeof agreement.canonical_listing?.title === "string"
      ? agreement.canonical_listing.title
      : "단계별 후원 계약";
  const listingSummary =
    typeof agreement.canonical_listing?.summary === "string"
      ? agreement.canonical_listing.summary
      : null;
  const listingRepository =
    typeof agreement.canonical_listing?.repositoryUrl === "string"
      ? agreement.canonical_listing.repositoryUrl
      : null;
  const transactions = (transactionData ?? []) as TransactionRow[];
  const counterpartyName =
    role === "sponsor"
      ? developer?.display_name ?? "미정"
      : sponsor?.company_name ?? "미정";
  const myWalletAddress = checksumAddress(wallet?.address ?? null);
  const disputed = currentMilestone?.state === "disputed";
  const atRisk = disputed || agreement.state === "failed";
  // A refund or a failure ends the escrow with its milestones still `pending`.
  // Nothing can be submitted against them and no dispute can be opened on them,
  // so their deadline lines would be asking for work the contract no longer
  // accepts.
  const agreementClosed = [
    "completed",
    "refundable",
    "refunded",
    "failed",
  ].includes(agreement.state);
  const claimable =
    onchain.claimableAmount !== null && onchain.claimableAmount > 0n
      ? onchain.claimableAmount
      : null;
  // nextAction() answers from the agreement state alone, and every terminal
  // state -- completed, refunded, and a resolved dispute -- answers "확인" even
  // when the contract is still holding this party's money. Approval only credits
  // `claimable`; the transfer needs its own withdrawal. So once the workflow has
  // nothing left to do, an unclaimed balance becomes the task, otherwise the
  // banner would send someone away from money that is theirs.
  const settled =
    ["completed", "refunded", "refundable"].includes(agreement.state) ||
    currentMilestone === null ||
    currentMilestone.state === "resolved";
  const withdrawalIsTheTask = claimable !== null && settled;
  const nextActionText = withdrawalIsTheTask
    ? `출금 가능액 ${formatEther(claimable)} ETH 전액 출금`
    : nextAction(role, agreement.state, currentMilestone?.state ?? null);
  const waitingOnOther =
    !atRisk && !withdrawalIsTheTask && nextActionText.includes("대기");
  // The banner names one of two things: a task this party can do now, or a wait
  // on someone else. A disputed milestone is also a wait -- on the administrator
  // -- so the label follows the sentence, not the risk colour.
  const nextActionLabel =
    !withdrawalIsTheTask && nextActionText.includes("대기")
      ? "기다리는 중"
      : "지금 할 일";
  // One line, and never the same line twice: the dispute block further down
  // already explains how a dispute is settled, so the head only names the step
  // that is stuck.
  const nextActionNote = withdrawalIsTheTask
    ? "이 계약뿐 아니라 지금 이 지갑에 쌓인 금액이 한 번에 들어옵니다."
    : currentMilestone
    ? disputed
      ? `${currentMilestone.milestone_index + 1}단계 「${currentMilestone.title}」 지급이 멈췄습니다.`
      : `${currentMilestone.milestone_index + 1}단계 「${currentMilestone.title}」 · 기한 ${formatDate(currentMilestone.due_at)}`
    : agreement.state === "draft"
      ? "예치가 끝나야 개발자가 작업을 시작할 수 있습니다."
      : null;
  const showApplicantsLink =
    role === "sponsor" &&
    agreement.source_type === "open_rfp" &&
    agreement.state === "funded_unassigned";
  const applicantsHref = `/sponsors/agreements/${agreement.id}/applicants`;
  // The head button has to run the very task the "지금 할 일" line names. When a
  // developer has both an unclaimed balance and a milestone waiting on evidence,
  // actions[0] is the withdrawal while nextAction() says "증거 제출" -- so the
  // milestone task is picked first and the withdrawal stays in the action panel.
  const primaryAction = canSubmit
    ? { label: "결과 제출", href: "#milestone-evidence" }
    : actions.length
      ? { label: actions[0].label, href: "#onchain-actions" }
      : showApplicantsLink
        ? { label: "지원자 검토", href: applicantsHref }
        : canRequestRevision
          ? { label: "수정 요청", href: "#milestone-evidence" }
          : null;

  return (
    <main>
      <div className="workspace-head">
        <div className="section-shell stack">
          <div className="page-head-row">
            <div>
              <p className="eyebrow">
                {agreement.source_type === "direct_offer"
                  ? "직접 제안"
                  : "공개 모집"}
              </p>
              <h1 className="workspace-title">{listingTitle}</h1>
              <p className="workspace-sub">
                {role === "sponsor" ? "개발자" : "후원사"} {counterpartyName} ·
                총 {formatEther(totalAmount)} ETH · {milestones.length}단계
              </p>
            </div>
            <div className="badge-row">
              <span className={agreementBadgeClass(agreement.state)}>
                {agreementStateLabel(agreement.state)}
              </span>
              {!onchain.available ? (
                <span className="badge badge-wait">체인 확인 전</span>
              ) : onchain.state && onchain.state !== agreement.state ? (
                <span className="badge badge-wait">
                  체인 기록은 {agreementStateLabel(onchain.state)}
                </span>
              ) : (
                <span className="badge badge-chain">체인 확인됨</span>
              )}
            </div>
          </div>

          <div
            className={
              atRisk
                ? "next-action next-action-risk"
                : waitingOnOther
                  ? "next-action next-action-wait"
                  : "next-action"
            }
          >
            <div>
              <span>{nextActionLabel}</span>
              <strong>{nextActionText}</strong>
              {nextActionNote ? <p>{nextActionNote}</p> : null}
              {showApplicantsLink && primaryAction?.href !== applicantsHref ? (
                <Link className="link" href={applicantsHref}>
                  지원자 목록 보기
                </Link>
              ) : null}
            </div>
            {primaryAction ? (
              <Link className="button" href={primaryAction.href}>
                {primaryAction.label}
              </Link>
            ) : null}
          </div>
        </div>
      </div>

      <div className="section-shell workspace-body">
        <section className="stack" aria-labelledby="milestones-title">
          <div className="section-head">
            <h2 id="milestones-title">단계</h2>
            <p>
              승인은 출금 가능 금액을 쌓을 뿐, 송금은 별도 출금입니다.
            </p>
          </div>

          {milestones.length ? (
            <div className="milestones">
              {milestones.map((milestone) => {
                const isCurrent = currentMilestone?.id === milestone.id;
                const milestoneSubmissions = submissions.filter(
                  (submission) =>
                    submission.agreement_milestone_id === milestone.id,
                );
                const milestoneRevisions = revisions.filter(
                  (revision) =>
                    revision.agreement_milestone_id === milestone.id,
                );
                // A milestone can now carry several disputes rows: at most one
                // live attempt plus any number of cancelled ones left behind by
                // a failed wallet intent. Rows arrive newest-first, so a plain
                // find() would let a later abandoned attempt hide the real
                // dispute.
                const milestoneDisputes = disputes.filter(
                  (dispute) =>
                    dispute.agreement_milestone_id === milestone.id,
                );
                const milestoneDispute =
                  milestoneDisputes.find(
                    (dispute) => dispute.intent_status !== "cancelled",
                  ) ??
                  milestoneDisputes[0] ??
                  null;
                const stepNumber = milestone.milestone_index + 1;
                // A milestone with nothing left to do -- settled, or left behind
                // by a closed agreement -- says nothing about deadlines. Only
                // the current one can be disputed (`_requireCurrentMilestone`
                // reverts everything else), so a later milestone is waiting on
                // the one before it rather than on its own deadline.
                const settledMilestone =
                  ["claimable", "resolved"].includes(milestone.state) ||
                  agreementClosed;
                const lockedMilestone =
                  !isCurrent && milestone.state === "pending";
                const disputeOpensAt = new Date(
                  new Date(milestone.due_at).getTime() +
                    milestone.grace_period_seconds * 1_000,
                ).toISOString();
                const metaLines: string[] = [];
                if (!settledMilestone) {
                  metaLines.push(
                    milestone.grace_period_seconds > 0 || lockedMilestone
                      ? `${formatDate(milestone.due_at)}까지 제출`
                      : `${formatDate(milestone.due_at)}까지 제출 · 지나면 후원사가 분쟁을 열 수 있습니다.`,
                  );
                  if (lockedMilestone) {
                    metaLines.push("앞 단계가 끝나야 제출할 수 있습니다.");
                  } else if (milestone.grace_period_seconds > 0) {
                    metaLines.push(
                      `${formatDate(disputeOpensAt)}이 지나면 후원사가 분쟁을 열 수 있습니다.`,
                    );
                  }
                }
                const historySummary = [
                  milestoneSubmissions.length
                    ? `제출 ${milestoneSubmissions.length}건`
                    : null,
                  milestoneRevisions.length
                    ? `수정 요청 ${milestoneRevisions.length}건`
                    : null,
                  milestoneDispute ? "분쟁 1건" : null,
                ]
                  .filter((item): item is string => item !== null)
                  .join(" · ");

                // The acceptance criteria hash is recorded per milestone, not
                // per agreement, so it belongs beside the criteria it commits
                // to -- every milestone, not only the one in progress.
                const condition = (
                  <Fragment>
                    {milestone.description ? (
                      <p className="preserve-lines">{milestone.description}</p>
                    ) : null}
                    <p className="preserve-lines">
                      {milestone.acceptance_criteria ??
                        "이 단계의 완료 조건 본문은 원본 제안서에서 확인해야 합니다."}
                    </p>
                    <dl className="facts">
                      <div>
                        <dt>완료 조건 해시</dt>
                        <dd>{milestone.acceptance_criteria_hash}</dd>
                      </div>
                    </dl>
                  </Fragment>
                );

                const history = (
                  <Fragment>
                    {milestoneSubmissions.map((submission) => {
                      const evaluation = evaluations.find(
                        (candidate) =>
                          candidate.milestone_submission_id === submission.id,
                      );
                      const latestJob = evaluation?.evaluation_jobs?.at(-1);
                      const result = latestJob?.evaluation_results ?? null;
                      return (
                        <div className="evidence" key={submission.id}>
                          <div className="evidence-head">
                            <span>
                              제출한 내용 · {submission.submission_number}회차
                            </span>
                            <time dateTime={submission.submitted_at}>
                              {formatDate(submission.submitted_at)}
                            </time>
                          </div>
                          <div className="badge-row">
                            <span className="badge badge-off">
                              개발자가 올린 내용
                            </span>
                            <span
                              className={intentBadgeClass(
                                submission.intent_status,
                              )}
                            >
                              {intentStatusLabel(submission.intent_status)}
                            </span>
                          </div>
                          <p>
                            <Link
                              className="link"
                              href={`${submission.repository_url.replace(/\/$/, "")}/commit/${submission.commit_sha}`}
                              target="_blank"
                              rel="noreferrer"
                            >
                              커밋 {shortHash(submission.commit_sha)} ↗
                            </Link>
                          </p>
                          {submission.pull_request_url ? (
                            <p>
                              <Link
                                className="link"
                                href={submission.pull_request_url}
                                target="_blank"
                                rel="noreferrer"
                              >
                                Pull Request 열기 ↗
                              </Link>
                            </p>
                          ) : null}
                          {submission.documentation_url ? (
                            <p>
                              <Link
                                className="link"
                                href={submission.documentation_url}
                                target="_blank"
                                rel="noreferrer"
                              >
                                제출 문서 열기 ↗
                              </Link>
                            </p>
                          ) : null}
                          {submission.test_evidence ? (
                            <div>
                              <p>
                                <strong>테스트 근거</strong>
                              </p>
                              <p className="preserve-lines">
                                {submission.test_evidence}
                              </p>
                            </div>
                          ) : null}
                          <dl className="facts">
                            <div>
                              <dt>제출 내용 해시</dt>
                              <dd>{submission.evidence_hash}</dd>
                            </div>
                          </dl>
                          <p className="field-hint">
                            제출한 내용 자체는 체인에 올라가지 않고, 내용을
                            확인할 수 있는 해시만 기록됩니다.
                          </p>
                          {submission.intent_status !== "confirmed" ? (
                            <p className="field-hint">
                              아직 체인에 올리지 않았습니다.
                            </p>
                          ) : null}
                          {submission.evaluation_requested ? (
                            <div>
                              <p>
                                <strong>참고 평가</strong> ·{" "}
                                {result
                                  ? `${Number(result.overall_score).toFixed(0)}점`
                                  : evaluationStatusLabel(
                                      latestJob?.status ??
                                        evaluation?.status ??
                                        "queued",
                                    )}
                              </p>
                              {result ? <p>{result.summary}</p> : null}
                              <p>승인 판단은 후원사가 합니다.</p>
                            </div>
                          ) : null}
                        </div>
                      );
                    })}

                    {milestoneRevisions.map((revision) => (
                      <div className="evidence" key={revision.id}>
                        <div className="evidence-head">
                          <span>수정 요청</span>
                          <time dateTime={revision.requested_at}>
                            {formatDate(revision.requested_at)}
                          </time>
                        </div>
                        <div className="badge-row">
                          <span className="badge badge-off">
                            후원사가 적은 사유
                          </span>
                          <span
                            className={intentBadgeClass(revision.intent_status)}
                          >
                            {intentStatusLabel(revision.intent_status)}
                          </span>
                        </div>
                        <p className="preserve-lines">{revision.reason}</p>
                        <p className="field-hint">
                          다시 제출하면 검토 기간이 처음부터 다시 시작합니다.
                        </p>
                      </div>
                    ))}

                    {milestoneDispute ? (
                      <div className="evidence" key={milestoneDispute.id}>
                        <div className="evidence-head">
                          <span>
                            분쟁 · 사유 코드 {milestoneDispute.reason_code}
                          </span>
                          <time dateTime={milestoneDispute.opened_at}>
                            {formatDate(milestoneDispute.opened_at)}
                          </time>
                        </div>
                        <div className="badge-row">
                          <span className="badge badge-risk">
                            {disputeStatusLabel(milestoneDispute.status)}
                          </span>
                          <span
                            className={intentBadgeClass(
                              milestoneDispute.intent_status,
                            )}
                          >
                            {intentStatusLabel(milestoneDispute.intent_status)}
                          </span>
                        </div>
                        <p className="preserve-lines">
                          {milestoneDispute.statement}
                        </p>
                        <p>
                          {milestoneDispute.opener_role === "sponsor"
                            ? "후원사"
                            : "개발자"}
                          가 제기했습니다.
                        </p>
                        {milestoneDispute.status === "resolved" ? (
                          <dl className="facts">
                            <div>
                              <dt>개발자 출금 가능액</dt>
                              <dd>
                                {formatAtomic(
                                  milestoneDispute.developer_amount_atomic,
                                )}
                              </dd>
                            </div>
                            <div>
                              <dt>후원사 환불 가능액</dt>
                              <dd>
                                {formatAtomic(
                                  milestoneDispute.sponsor_refund_atomic,
                                )}
                              </dd>
                            </div>
                          </dl>
                        ) : (
                          <p>
                            관리자가 증거를 검토하고 Safe 승인으로 이 단계
                            금액을 개발자 지급과 후원사 환불로 배분합니다.
                            한쪽에 전액이 갈 수도 있고, 나머지 단계는 그대로
                            진행됩니다.
                          </p>
                        )}
                      </div>
                    ) : null}
                  </Fragment>
                );

                return (
                  <Fragment key={milestone.id}>
                    <div
                      className="milestone"
                      data-state={milestoneVisualState(milestone, isCurrent)}
                    >
                      <span className="milestone-no">
                        {String(stepNumber).padStart(2, "0")}
                      </span>
                      <div>
                        <span className="milestone-title">
                          {milestone.title}
                        </span>
                        <p className="milestone-meta">
                          <span
                            className={milestoneBadgeClass(milestone.state)}
                          >
                            {milestoneStateLabel(milestone.state)}
                          </span>
                          {metaLines[0] ? ` ${metaLines[0]}` : null}
                        </p>
                        {metaLines.slice(1).map((line) => (
                          <p className="milestone-meta" key={line}>
                            {line}
                          </p>
                        ))}
                      </div>
                      <span className="milestone-amount">
                        {formatEther(BigInt(milestone.amount_atomic))} ETH
                      </span>
                    </div>

                    {isCurrent ? (
                      <Fragment>
                        <div className="evidence">
                          <div className="evidence-head">
                            <span>{stepNumber}단계 완료 조건</span>
                            <span>
                              후원사 검토{" "}
                              {formatDuration(milestone.review_period_seconds)}{" "}
                              · 지연 유예{" "}
                              {formatDuration(milestone.grace_period_seconds)}
                            </span>
                          </div>
                          {condition}
                        </div>
                        {history}
                      </Fragment>
                    ) : (
                      <details className="disclosure">
                        <summary>
                          {stepNumber}단계 완료 조건
                          {historySummary ? ` · ${historySummary}` : ""}
                        </summary>
                        <div className="disclosure-body">
                          {condition}
                          {history}
                        </div>
                      </details>
                    )}
                  </Fragment>
                );
              })}
            </div>
          ) : (
            <div className="empty">
              <h3>등록된 단계가 아직 없습니다</h3>
              <p>계약에 단계가 추가되면 여기에 순서대로 나타납니다.</p>
            </div>
          )}
        </section>

        {currentMilestone ? (
          <section className="stack" id="milestone-evidence">
            <AgreementEvidenceClient
              agreementId={agreement.id}
              milestoneIndex={currentMilestone.milestone_index}
              latestSubmissionId={latestConfirmedSubmission?.id ?? null}
              canSubmit={canSubmit}
              canRequestRevision={canRequestRevision}
              canDispute={canDispute}
            />
          </section>
        ) : null}

        <section className="stack" id="onchain-actions">
          <TestnetNotice />
          <AgreementActionClient
            agreementId={agreement.id}
            actions={actions}
          />
          {reviewTimeoutPendingAt ? (
            <p className="field-hint">
              검토 기한 {formatDate(reviewTimeoutPendingAt)} 이후에 청구할 수
              있습니다.
            </p>
          ) : null}
        </section>

        <div className="stack">
          <details className="disclosure">
            <summary>계약 개요와 저장소</summary>
            <div className="disclosure-body">
              {listingSummary ? (
                <p className="field-hint">{listingSummary}</p>
              ) : null}
              <dl className="desc-list">
                <div>
                  <dt>저장소</dt>
                  <dd>
                    {listingRepository ? (
                      <Link
                        className="link"
                        href={listingRepository}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {listingRepository} ↗
                      </Link>
                    ) : (
                      "저장소가 지정되지 않았습니다."
                    )}
                  </dd>
                </div>
                <div>
                  <dt>선정 마감</dt>
                  <dd>{formatDate(agreement.selection_deadline_at)}</dd>
                </div>
                <div>
                  <dt>수락 마감</dt>
                  <dd>
                    {agreement.acceptance_deadline_at
                      ? formatDate(agreement.acceptance_deadline_at)
                      : "개발자 선정 후 정해집니다."}
                  </dd>
                </div>
                <div>
                  <dt>계약 생성</dt>
                  <dd>{formatDate(agreement.created_at)}</dd>
                </div>
              </dl>
            </div>
          </details>

          <details className="disclosure">
            <summary>체인에 기록된 사실</summary>
            <div className="disclosure-body">
              <dl className="facts">
                <div>
                  <dt>계약 번호</dt>
                  <dd>
                    {agreement.onchain_agreement_id ??
                      "예치할 때 만들어집니다"}
                  </dd>
                </div>
                <div>
                  <dt>{role === "sponsor" ? "내 후원 지갑" : "내 정산 지갑"}</dt>
                  <dd>
                    {myWalletAddress ? (
                      <span className="addr">
                        <code>{myWalletAddress}</code>
                      </span>
                    ) : (
                      "연결된 지갑이 없습니다"
                    )}
                  </dd>
                </div>
                <div>
                  <dt>출금 가능액</dt>
                  <dd>
                    {onchain.claimableAmount === null
                      ? "체인 조회 후 표시"
                      : `${formatEther(onchain.claimableAmount)} ETH`}
                  </dd>
                </div>
                <div>
                  <dt>공고 조건 해시</dt>
                  <dd>{agreement.listing_terms_hash}</dd>
                </div>
                <div>
                  <dt>계약 조건 해시</dt>
                  <dd>
                    {agreement.agreement_terms_hash ??
                      "선정 전에는 아직 없습니다"}
                  </dd>
                </div>
              </dl>
            </div>
          </details>

          <details className="disclosure">
            <summary>거래 기록 {transactions.length}건</summary>
            <div className="disclosure-body">
              {transactions.length ? (
                transactions.map((transaction) => (
                  <div className="tx-record" key={transaction.id}>
                    <span>
                      {agreementActionLabel(transaction.action)} ·{" "}
                      {formatDate(transaction.created_at)}
                    </span>
                    <span>
                      {transactionStatusLabel(transaction.status)}
                      {transaction.transaction_hash ? (
                        <>
                          {" · "}
                          <Link
                            href={`${GIWA_SEPOLIA_EXPLORER_URL}/tx/${transaction.transaction_hash}`}
                            target="_blank"
                            rel="noreferrer"
                          >
                            Explorer에서 확인
                          </Link>
                        </>
                      ) : (
                        " · 지갑에서 제출되지 않음"
                      )}
                    </span>
                  </div>
                ))
              ) : (
                <div className="empty">
                  <h3>아직 거래 기록이 없습니다</h3>
                  <p>
                    지갑으로 실행한 요청은 사전확인과 블록 확정을 구분해 여기
                    쌓입니다.
                  </p>
                </div>
              )}
            </div>
          </details>
        </div>
      </div>
    </main>
  );
}

async function readOnchainRuntime(input: {
  agreementId: string | null;
  currentMilestoneIndex: number | null;
  walletAddress: string | null;
}): Promise<OnchainRuntime> {
  if (!input.agreementId) {
    return {
      available: false,
      state: null,
      currentMilestoneIndex: null,
      submittedAt: null,
      claimableAmount: null,
    };
  }
  try {
    const config = getGiwaRuntimeConfig();
    if (!config.escrowAddress) {
      throw new Error("Escrow is not configured.");
    }
    const client = createGiwaPublicClient(config);
    const agreement = (await client.readContract({
      address: config.escrowAddress,
      abi: gidanEscrowAbi,
      functionName: "getAgreement",
      args: [input.agreementId],
    })) as unknown as { state: number; currentMilestone: number };
    const currentMilestoneIndex = Number(agreement.currentMilestone);
    const [milestone, claimableAmount] = await Promise.all([
      input.currentMilestoneIndex === null
        ? Promise.resolve(null)
        : client.readContract({
            address: config.escrowAddress,
            abi: gidanEscrowAbi,
            functionName: "getMilestone",
            args: [input.agreementId, currentMilestoneIndex],
          }),
      input.walletAddress && isAddress(input.walletAddress)
        ? client.readContract({
            address: config.escrowAddress,
            abi: gidanEscrowAbi,
            functionName: "claimable",
            args: [getAddress(input.walletAddress) as Address],
          })
        : Promise.resolve(null),
    ]);
    const milestoneValue = milestone as unknown as {
      submittedAt: bigint | number;
    } | null;
    return {
      available: true,
      state: ONCHAIN_AGREEMENT_STATES[Number(agreement.state)] ?? null,
      currentMilestoneIndex,
      submittedAt: milestoneValue
        ? Number(milestoneValue.submittedAt)
        : null,
      claimableAmount:
        typeof claimableAmount === "bigint" ? claimableAmount : null,
    };
  } catch {
    return {
      available: false,
      state: null,
      currentMilestoneIndex: null,
      submittedAt: null,
      claimableAmount: null,
    };
  }
}

function availableActions(
  role: "sponsor" | "developer",
  agreement: AgreementRow,
  milestone: MilestoneRow | null,
  latestConfirmedSubmission: SubmissionRow | null,
  onchain: OnchainRuntime,
  now: number,
  totalAmount: bigint,
) {
  const actions: Array<{
    action: string;
    label: string;
    milestoneIndex?: number;
  }> = [];
  if (
    role === "sponsor" &&
    ["draft", "funding_submitted"].includes(agreement.state)
  ) {
    actions.push({
      action: "fund_escrow",
      label: `${formatEther(totalAmount)} ETH 예치`,
    });
  }
  if (
    role === "sponsor" &&
    agreement.state === "funded_unassigned" &&
    agreement.developer_id &&
    now <= new Date(agreement.selection_deadline_at).getTime()
  ) {
    actions.push({
      action: "assign_developer",
      label: "이 개발자 선정",
    });
  }
  if (agreement.state === "assigned") {
    const acceptanceDeadline = agreement.acceptance_deadline_at
      ? new Date(agreement.acceptance_deadline_at).getTime()
      : null;
    if (acceptanceDeadline !== null && now > acceptanceDeadline) {
      actions.push({
        action: "expire_assignment",
        label: "선정 취소하고 다시 모집",
      });
    } else if (role === "developer") {
      actions.push(
        { action: "accept_agreement", label: "계약 수락" },
        { action: "reject_assignment", label: "거절" },
      );
    }
  }
  if (
    role === "sponsor" &&
    ["funded_unassigned", "assigned"].includes(agreement.state) &&
    now > new Date(agreement.selection_deadline_at).getTime()
  ) {
    actions.push({
      action: "mark_refundable",
      label: "환불 신청",
    });
  }
  if (
    agreement.state === "active" &&
    milestone?.state === "submitted" &&
    latestConfirmedSubmission
  ) {
    if (role === "sponsor") {
      actions.push({
        action: "approve_milestone",
        label: "승인",
        milestoneIndex: milestone.milestone_index,
      });
    } else if (
      onchain.submittedAt &&
      now >
        (onchain.submittedAt + milestone.review_period_seconds) * 1_000
    ) {
      actions.push({
        action: "claim_review_timeout",
        label: "검토 지연으로 청구",
        milestoneIndex: milestone.milestone_index,
      });
    }
  }
  if (role === "sponsor" && agreement.state === "refundable") {
    actions.push({
      action: "refund_payment",
      label: "환불 확정",
    });
  }
  if (onchain.claimableAmount !== null && onchain.claimableAmount > 0n) {
    actions.push({
      action: "withdraw_payment",
      label: `출금 가능액 ${formatEther(onchain.claimableAmount)} ETH 전액 출금`,
    });
  }
  return actions;
}

function canOpenDispute(
  role: "sponsor" | "developer",
  agreement: AgreementRow,
  milestone: MilestoneRow | null,
  reviewDeadline: number | null,
  now: number,
) {
  if (agreement.state !== "active" || !milestone) return false;
  if (milestone.state === "revision_requested") return true;
  if (milestone.state === "submitted") {
    return role === "developer" || reviewDeadline === null || now <= reviewDeadline;
  }
  if (milestone.state === "pending") {
    return (
      role === "sponsor" &&
      now >
        new Date(milestone.due_at).getTime() +
          milestone.grace_period_seconds * 1_000
    );
  }
  return false;
}


/**
 * Presentation only. Solid badges are facts the chain has confirmed, dashed ones
 * are still open, red is a dispute or a failure.
 */
function agreementBadgeClass(state: string) {
  if (state === "failed") return "badge badge-risk";
  if (state === "completed" || state === "refunded") return "badge badge-ok";
  if (state === "active") return "badge badge-chain";
  return "badge badge-wait";
}

function intentBadgeClass(status: string) {
  if (status === "confirmed") return "badge badge-chain";
  if (status === "cancelled") return "badge badge-off";
  return "badge badge-wait";
}

/**
 * Solid for a state the escrow contract has already recorded (an approval or a
 * settlement), dashed for one that is still only a claim or a wait.
 */
function milestoneBadgeClass(state: string) {
  if (state === "disputed") return "badge badge-risk";
  if (state === "claimable" || state === "resolved") return "badge badge-chain";
  return "badge badge-wait";
}

function milestoneVisualState(milestone: MilestoneRow, isCurrent: boolean) {
  if (milestone.state === "disputed") return "risk";
  if (milestone.state === "claimable" || milestone.state === "resolved") {
    return "done";
  }
  return isCurrent ? "now" : undefined;
}

function checksumAddress(value: string | null) {
  if (!value) return null;
  return isAddress(value) ? getAddress(value) : value;
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("ko-KR", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Seoul",
  }).format(new Date(value));
}

function formatDuration(seconds: number) {
  const days = seconds / 86_400;
  if (Number.isInteger(days) && days >= 1) return `${days}일`;
  const hours = seconds / 3_600;
  if (Number.isInteger(hours) && hours >= 1) return `${hours}시간`;
  return `${Math.ceil(seconds / 60)}분`;
}

function shortHash(value: string) {
  return `${value.slice(0, 8)}…${value.slice(-6)}`;
}

function formatAtomic(value: string | null) {
  return value === null ? "기록 없음" : `${formatEther(BigInt(value))} ETH`;
}

async function currentTimestamp() {
  return Date.now();
}
