/**
 * The single Korean vocabulary for GIDAN's database enums.
 *
 * Before this module every screen carried its own map and they had drifted:
 * `draft` was "예치 전" on the agreement detail and "예치 필요" on the sponsor
 * dashboard, `funding_submitted` was "예치 제출됨" in one place and "블록 확정 중"
 * in another, `funded_unassigned` was "예치 완료·선정 전" versus "지원자 선정".
 * Moving dashboard -> list -> detail made a contract look like it had changed
 * state when only the page had.
 *
 * Wording rules used here:
 *   * Name the state, not the action. "다음 행동" is a separate question and has
 *     its own function.
 *   * Distinguish "submitted to the chain" from "confirmed on the chain",
 *     because that difference decides whether the product may act on the value.
 *   * Never surface a raw enum. Unknown values fall through to the raw string so
 *     a new enum member is visible rather than silently blank.
 */

const AGREEMENT_STATE_LABELS: Record<string, string> = {
  none: "온체인 계약 없음",
  draft: "예치 전",
  funding_submitted: "예치 블록 확정 중",
  funded_unassigned: "예치 완료·개발자 선정 전",
  assigned: "개발자 수락 대기",
  active: "진행 중",
  completed: "완료",
  refundable: "환불 가능",
  refunded: "환불 완료",
  failed: "처리 실패",
};

const MILESTONE_STATE_LABELS: Record<string, string> = {
  pending: "제출 대기",
  submitted: "후원사 검토 중",
  revision_requested: "수정 요청됨",
  claimable: "지급 청구 가능",
  disputed: "분쟁 중",
  resolved: "정산 완료",
};

const INTENT_STATUS_LABELS: Record<string, string> = {
  draft: "지갑 확인 전",
  prepared: "지갑 서명 대기",
  submitted: "블록 확정 대기",
  confirmed: "온체인 확정",
  cancelled: "취소됨",
};

const DISPUTE_STATUS_LABELS: Record<string, string> = {
  open: "접수됨",
  under_review: "관리자 검토 중",
  resolved: "Safe 정산 확정",
};

/**
 * `review_required` used to read "사람 검토 필요", which was a lie in both
 * directions: nobody reviews it and there is no screen to review it on. It is
 * the ordinary success terminal state -- `publish_developer_listing` accepts it
 * as-is and publishes the profile -- so the label now says what the developer
 * can actually do next.
 *
 * `collecting`, `completed` and `cancelled` survive only because the CHECK
 * constraints still allow them; no worker writes any of the three, so a screen
 * that renders them is showing a state the system cannot reach.
 */
const EVALUATION_STATUS_LABELS: Record<string, string> = {
  queued: "평가 대기",
  evaluating: "평가 중",
  running: "평가 중",
  succeeded: "평가 완료",
  review_required: "평가 완료 · 공개 가능",
  failed: "평가 실패",
  // 아래 셋은 기록되지 않는다. 값이 보이면 데이터가 잘못된 것이다.
  collecting: "근거 수집 중",
  completed: "평가 완료",
  cancelled: "평가 취소",
};

const TRANSACTION_STATUS_LABELS: Record<string, string> = {
  wallet_confirming: "지갑 확인 전",
  submitted: "제출됨",
  preconfirmed: "사전확인",
  confirmed: "일반 블록 확정",
  safe: "Safe 확정",
  finalized: "최종화",
  failed: "실패",
  replaced: "교체됨",
  cancelled: "취소됨",
};

const AGREEMENT_ACTION_LABELS: Record<string, string> = {
  fund_escrow: "후원금 예치",
  assign_developer: "개발자 선정",
  reject_assignment: "제안 거절",
  expire_assignment: "선정 만료",
  accept_agreement: "계약 수락",
  submit_milestone: "마일스톤 제출",
  request_revision: "수정 요청",
  approve_milestone: "마일스톤 승인",
  claim_review_timeout: "리뷰 지연 청구",
  open_dispute: "분쟁 제기",
  resolve_dispute: "분쟁 정산",
  mark_refundable: "환불 전환",
  refund_payment: "환불 확정",
  withdraw_payment: "출금",
};

/**
 * "Open RFP" is what the schema and the plan documents call it, and it leaked
 * onto four screens through this map. Nobody outside the team reads it, so the
 * label says what it is: anyone may apply, versus one named developer.
 */
const SOURCE_TYPE_LABELS: Record<string, string> = {
  direct_offer: "직접 제안",
  open_rfp: "공개 모집",
};

function label(labels: Record<string, string>, value: string | null) {
  if (!value) return null;
  return labels[value] ?? value;
}

export function agreementStateLabel(state: string) {
  return label(AGREEMENT_STATE_LABELS, state) ?? state;
}

export function milestoneStateLabel(state: string) {
  return label(MILESTONE_STATE_LABELS, state) ?? state;
}

/**
 * Agreement and milestone states share no values, so a few screens that only
 * have one string to render can use this. Prefer the specific function when the
 * caller knows which column it holds.
 */
export function agreementOrMilestoneStateLabel(state: string) {
  return (
    AGREEMENT_STATE_LABELS[state] ?? MILESTONE_STATE_LABELS[state] ?? state
  );
}

export function intentStatusLabel(status: string) {
  return label(INTENT_STATUS_LABELS, status) ?? status;
}

export function disputeStatusLabel(status: string) {
  return label(DISPUTE_STATUS_LABELS, status) ?? status;
}

export function evaluationStatusLabel(status: string) {
  return label(EVALUATION_STATUS_LABELS, status) ?? status;
}

export function transactionStatusLabel(status: string) {
  return label(TRANSACTION_STATUS_LABELS, status) ?? status;
}

export function agreementActionLabel(action: string) {
  return label(AGREEMENT_ACTION_LABELS, action) ?? action;
}

export function sourceTypeLabel(sourceType: string) {
  return label(SOURCE_TYPE_LABELS, sourceType) ?? sourceType;
}

/**
 * What this party should do next, or what they are waiting on. Both roles read
 * the same agreement row, so the answer has to be role-specific -- "제출 증거
 * 검토" is the sponsor's job and "증거 제출" is the developer's, and telling
 * either one the other's task is worse than saying nothing.
 */
export function nextAction(
  role: "sponsor" | "developer",
  agreementState: string,
  milestoneState: string | null,
) {
  if (agreementState === "draft") {
    return role === "sponsor" ? "전체 후원금 예치" : "후원사 예치 대기";
  }
  if (agreementState === "funding_submitted") {
    return "예치 블록 확정 대기";
  }
  if (agreementState === "funded_unassigned") {
    return role === "sponsor" ? "지원자 검토·선정" : "후원사 선정 대기";
  }
  if (agreementState === "assigned") {
    return role === "developer" ? "계약 수락" : "개발자 수락 대기";
  }
  if (agreementState === "active") {
    switch (milestoneState) {
      case "pending":
        return role === "developer" ? "증거 제출" : "개발자 제출 대기";
      case "submitted":
        return role === "sponsor" ? "제출 증거 검토" : "후원사 검토 대기";
      case "revision_requested":
        return role === "developer" ? "수정 후 재제출" : "개발자 재제출 대기";
      case "claimable":
        return role === "developer" ? "출금" : "개발자 출금 대기";
      case "disputed":
        return "관리자 분쟁 검토 대기";
      case "resolved":
        return "정산 결과 확인";
      default:
        return "다음 마일스톤 대기";
    }
  }
  if (agreementState === "refundable") {
    return role === "sponsor" ? "환불 확정" : "후원사 환불 진행";
  }
  if (agreementState === "completed") return "정산 기록 확인";
  if (agreementState === "refunded") return "환불 기록 확인";
  if (agreementState === "failed") return "실패 사유 확인";
  return "상태 확인";
}
