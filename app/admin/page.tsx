import Link from "next/link";
import { notFound } from "next/navigation";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type Queue = {
  href: string;
  title: string;
  meta: string;
  /** Right-hand figure. Chain reconciliation has no queue to count. */
  amount: string;
  badgeClassName: string;
  badgeText: string;
};

const CURSOR_STATUS_LABELS: Record<string, string> = {
  idle: "대기",
  syncing: "읽는 중",
  reconciling: "다시 맞추는 중",
  failed: "멈춤",
};

export default async function AdminHomePage() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) notFound();
  const { data: administrator } = await supabase
    .from("users")
    .select("id")
    .eq("id", user.id)
    .eq("role", "admin")
    .maybeSingle();
  if (!administrator) notFound();

  const admin = createSupabaseAdminClient();
  const [
    eligibility,
    sponsors,
    disputes,
    pendingTransactions,
    failedCursors,
  ] = await Promise.all([
    admin
      .from("developer_eligibility")
      .select("id", { count: "exact", head: true })
      .eq("status", "pending"),
    admin
      .from("sponsor_verification_requests")
      .select("id", { count: "exact", head: true })
      .eq("status", "pending"),
    // Same gate as the dispute queue: only an on-chain confirmed DisputeOpened
    // is a real case, and only open/under_review still needs a person.
    admin
      .from("disputes")
      .select("id", { count: "exact", head: true })
      .eq("intent_status", "confirmed")
      .in("status", ["open", "under_review"]),
    admin
      .from("chain_transactions")
      .select("id", { count: "exact", head: true })
      .in("status", ["submitted", "preconfirmed"]),
    // Read as rows, not a count: this queue has no waiting list to size, and
    // what an operator needs to see is how far the indexer has actually read.
    admin
      .from("chain_sync_cursors")
      .select("status, next_block_number"),
  ]);

  const eligibilityCount = eligibility.error ? null : eligibility.count ?? 0;
  const sponsorCount = sponsors.error ? null : sponsors.count ?? 0;
  const disputeCount = disputes.error ? null : disputes.count ?? 0;
  const pendingChainCount = pendingTransactions.error
    ? null
    : pendingTransactions.count ?? 0;
  const cursorRows = failedCursors.error ? null : failedCursors.data ?? [];
  const failedCursorCount =
    cursorRows === null
      ? null
      : cursorRows.filter((cursor) => cursor.status === "failed").length;
  // next_block_number is the first block not read yet, so the last one actually
  // synced is the block before it. A cursor that has never advanced past the
  // deployment block has read nothing, and this must not round that up to 0.
  const lastSyncedBlock =
    cursorRows === null || cursorRows.length === 0
      ? null
      : Math.max(
          ...cursorRows.map((cursor) => Number(cursor.next_block_number) - 1),
        );
  const cursorStatus =
    cursorRows === null || cursorRows.length === 0
      ? null
      : cursorRows.some((cursor) => cursor.status === "failed")
        ? "failed"
        : cursorRows.some((cursor) =>
              ["syncing", "reconciling"].includes(cursor.status),
            )
          ? "syncing"
          : "idle";

  const queues: Queue[] = [
    {
      href: "/admin/eligibility",
      title: "대학생 자격",
      meta: "개발자가 올린 비공개 증빙과 파일 지문을 확인하고 승인하거나 반려합니다.",
      amount: waitingAmount(eligibilityCount),
      ...waitingBadge(eligibilityCount, "검토 대기", "대기 없음"),
    },
    {
      href: "/admin/sponsors",
      title: "후원사 확인",
      meta: "공식 도메인과 담당자 연락처를 확인하고 후원사 자격을 결정합니다.",
      amount: waitingAmount(sponsorCount),
      ...waitingBadge(sponsorCount, "검토 대기", "대기 없음"),
    },
    {
      href: "/admin/disputes",
      title: "분쟁",
      meta: "체인에서 제기가 확정된 분쟁의 증거를 읽고 Safe 배분을 제안합니다.",
      amount: waitingAmount(disputeCount),
      ...riskBadge(disputeCount, "사람 판단 필요", "대기 없음"),
    },
    {
      href: "/admin/chain-reconciliation",
      title: "체인 대사",
      meta: "이벤트 읽기가 멈추면 화면은 체인보다 뒤처진 값을 보여 줍니다.",
      amount:
        cursorRows === null
          ? "확인 실패"
          : lastSyncedBlock === null || lastSyncedBlock < 0
            ? "아직 읽은 블록이 없습니다"
            : `마지막 동기화 블록 ${lastSyncedBlock}`,
      ...chainBadge(cursorStatus),
    },
  ];

  const focus = pickFocus({
    eligibilityCount,
    sponsorCount,
    disputeCount,
    pendingChainCount,
    failedCursorCount,
  });

  return (
    <main>
      <div className="page section-shell">
        <div className="page-head">
          <div>
            <p className="eyebrow">관리자</p>
            <h1>검토 대기열</h1>
          </div>
          <p>사람이 읽고 결정해야 하는 네 가지입니다.</p>
        </div>

        <div className="stack-lg">
          <div className={focus.className}>
            <div>
              <span>지금 할 일</span>
              <strong>{focus.title}</strong>
              <p>{focus.description}</p>
            </div>
            {focus.primary ? (
              <Link className="button" href={focus.href}>
                {focus.actionLabel}
              </Link>
            ) : (
              <Link className="link" href={focus.href}>
                {focus.actionLabel}
              </Link>
            )}
          </div>

          <div className="record-list">
            {queues.map((queue) => (
              <Link className="record" href={queue.href} key={queue.href}>
                <div className="record-main">
                  <h2 className="record-title">{queue.title}</h2>
                  <p className="record-meta">{queue.meta}</p>
                </div>
                <div className="record-side">
                  <span className="record-amount">{queue.amount}</span>
                  <span className={queue.badgeClassName}>
                    {queue.badgeText}
                  </span>
                </div>
              </Link>
            ))}
          </div>
        </div>
      </div>
    </main>
  );
}

type BadgeChoice = { badgeClassName: string; badgeText: string };

function waitingAmount(count: number | null) {
  return count === null ? "확인 실패" : `${count}건 대기`;
}

function waitingBadge(
  count: number | null,
  waiting: string,
  clear: string,
): BadgeChoice {
  if (count === null) {
    return {
      badgeClassName: "badge badge-risk",
      badgeText: "건수를 세지 못함",
    };
  }
  return count > 0
    ? { badgeClassName: "badge badge-wait", badgeText: waiting }
    : { badgeClassName: "badge badge-ok", badgeText: clear };
}

function riskBadge(
  count: number | null,
  waiting: string,
  clear: string,
): BadgeChoice {
  if (count === null) {
    return {
      badgeClassName: "badge badge-risk",
      badgeText: "건수를 세지 못함",
    };
  }
  return count > 0
    ? { badgeClassName: "badge badge-risk", badgeText: waiting }
    : { badgeClassName: "badge badge-ok", badgeText: clear };
}

function chainBadge(status: string | null): BadgeChoice {
  if (status === null) {
    return {
      badgeClassName: "badge badge-risk",
      badgeText: "읽기 상태를 확인하지 못함",
    };
  }
  if (status === "failed") {
    return {
      badgeClassName: "badge badge-risk",
      badgeText: CURSOR_STATUS_LABELS.failed,
    };
  }
  return status === "syncing"
    ? {
        badgeClassName: "badge badge-wait",
        badgeText: CURSOR_STATUS_LABELS.syncing,
      }
    : {
        badgeClassName: "badge badge-ok",
        badgeText: CURSOR_STATUS_LABELS.idle,
      };
}

type Focus = {
  className: string;
  title: string;
  description: string;
  href: string;
  actionLabel: string;
  primary: boolean;
};

/**
 * A queue whose count could not be read. Saying nothing is waiting there would
 * be a claim the page cannot make, so the focus slot admits the gap and sends
 * the operator to that queue to look with their own eyes.
 */
function cannotCount(href: string, actionLabel: string): Focus {
  return {
    className: "next-action next-action-risk",
    title: "대기 건수를 세지 못했습니다",
    description:
      "숫자를 읽지 못했을 뿐, 밀린 일이 없다는 뜻은 아닙니다. 해당 대기열을 직접 열어 확인하세요.",
    href,
    actionLabel,
    primary: true,
  };
}

function pickFocus(counts: {
  eligibilityCount: number | null;
  sponsorCount: number | null;
  disputeCount: number | null;
  pendingChainCount: number | null;
  failedCursorCount: number | null;
}): Focus {
  // A count this ladder has not reached yet may hide work more urgent than the
  // one it would otherwise name. `?? 0` at each rung would read a failed count
  // as "nothing waiting" and let a lower queue claim the top slot, which is the
  // same lie as the all-zero case handled at the bottom.
  if (counts.failedCursorCount === null) {
    return cannotCount("/admin/chain-reconciliation", "체인 대사부터 열기");
  }
  if (counts.failedCursorCount > 0) {
    return {
      className: "next-action next-action-risk",
      title: "체인 동기화가 멈춰 있습니다",
      description:
        "이벤트를 읽지 못하는 동안 화면의 상태는 온체인보다 뒤처집니다. 실패 사유를 먼저 확인하세요.",
      href: "/admin/chain-reconciliation",
      actionLabel: "동기화 실패 사유 확인",
      primary: true,
    };
  }
  if (counts.disputeCount === null) {
    return cannotCount("/admin/disputes", "분쟁 대기열부터 열기");
  }
  if (counts.disputeCount > 0) {
    return {
      className: "next-action next-action-risk",
      title: `분쟁 ${counts.disputeCount}건 심사`,
      description:
        "예치금이 묶여 있는 상태입니다. 증거를 읽고 배분을 제안해야 정산이 다시 움직입니다.",
      href: "/admin/disputes",
      actionLabel: "분쟁 검토 시작",
      primary: true,
    };
  }
  if (counts.eligibilityCount === null) {
    return cannotCount("/admin/eligibility", "자격 증빙 대기열부터 열기");
  }
  if (counts.eligibilityCount > 0) {
    return {
      className: "next-action",
      title: `대학생 자격 ${counts.eligibilityCount}건 검토`,
      description:
        "승인 전까지 개발자는 공개 프로필에 자격을 표시할 수 없습니다.",
      href: "/admin/eligibility",
      actionLabel: "증빙 검토 시작",
      primary: true,
    };
  }
  if (counts.sponsorCount === null) {
    return cannotCount("/admin/sponsors", "후원사 확인 대기열부터 열기");
  }
  if (counts.sponsorCount > 0) {
    return {
      className: "next-action",
      title: `후원사 확인 ${counts.sponsorCount}곳 검토`,
      description:
        "승인 전까지 후원사는 검증 표시 없이 활동합니다.",
      href: "/admin/sponsors",
      actionLabel: "후원사 확인 시작",
      primary: true,
    };
  }
  if (counts.pendingChainCount === null) {
    return cannotCount("/admin/chain-reconciliation", "체인 대사부터 열기");
  }
  if (counts.pendingChainCount > 0) {
    return {
      className: "next-action next-action-wait",
      title: `체인 트랜잭션 ${counts.pendingChainCount}건 확정 대기`,
      description:
        "사람이 할 일은 없습니다. 블록이 확정되면 상태가 저절로 바뀝니다.",
      href: "/admin/chain-reconciliation",
      actionLabel: "확정 대기 목록 보기",
      primary: false,
    };
  }
  // Reaching here means every queue counted zero -- unless a count failed, in
  // which case saying "처리할 검토가 없습니다" would be a claim the page cannot
  // make.
  const counted = [
    counts.eligibilityCount,
    counts.sponsorCount,
    counts.disputeCount,
    counts.pendingChainCount,
    counts.failedCursorCount,
  ];
  if (counted.some((count) => count === null)) {
    return {
      className: "next-action next-action-risk",
      title: "대기 건수를 세지 못했습니다",
      description:
        "숫자를 읽지 못했을 뿐, 밀린 일이 없다는 뜻은 아닙니다. 아래 대기열을 하나씩 열어 확인하세요.",
      href: "/admin/disputes",
      actionLabel: "분쟁 대기열부터 열기",
      primary: true,
    };
  }
  return {
    className: "next-action next-action-wait",
    title: "대기 중인 건이 없습니다",
    description:
      "새 신청이나 분쟁이 들어오면 아래 목록의 숫자가 올라갑니다.",
    href: "/admin/chain-reconciliation",
    actionLabel: "체인 대사 상태 보기",
    primary: false,
  };
}
