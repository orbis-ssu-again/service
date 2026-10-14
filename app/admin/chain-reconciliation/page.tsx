import { revalidatePath } from "next/cache";
import Link from "next/link";
import { notFound } from "next/navigation";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  createGiwaPublicClient,
  getGiwaRuntimeConfig,
} from "@/packages/blockchain/config";
import { runGiwaIndexer } from "@/packages/blockchain/indexer-service";
import {
  agreementActionLabel,
  transactionStatusLabel,
} from "@/packages/domain/labels";

export const dynamic = "force-dynamic";

const CURSOR_STATUS_LABELS: Record<string, string> = {
  idle: "대기",
  syncing: "읽는 중",
  reconciling: "다시 맞추는 중",
  failed: "멈춤",
};

const CURSOR_STATUS_BADGES: Record<string, string> = {
  idle: "badge badge-ok",
  syncing: "badge badge-wait",
  reconciling: "badge badge-wait",
  failed: "badge badge-risk",
};

const TRANSACTION_STATUS_BADGES: Record<string, string> = {
  wallet_confirming: "badge badge-wait",
  submitted: "badge badge-wait",
  preconfirmed: "badge badge-wait",
  confirmed: "badge badge-chain",
  safe: "badge badge-chain",
  finalized: "badge badge-chain",
  failed: "badge badge-risk",
  replaced: "badge badge-off",
  cancelled: "badge badge-off",
};

export default async function AdminChainReconciliationPage() {
  const administrator = await getAdministrator();
  if (!administrator) notFound();
  const admin = createSupabaseAdminClient();
  const [
    { data: contracts, error: contractsError },
    { data: cursors, error: cursorsError },
    { data: transactions, error: transactionsError },
  ] = await Promise.all([
      admin
        .from("blockchain_contracts")
        .select(
          "id, name, version, address, deployed_block_number, is_active, explorer_url",
        )
        .order("created_at", { ascending: false }),
      admin
        .from("chain_sync_cursors")
        .select(
          "id, contract_id, next_block_number, last_safe_block_number, last_finalized_block_number, status, failure_reason, updated_at",
        ),
      admin
        .from("chain_transactions")
        .select(
          "id, action, status, transaction_hash, failure_reason, submitted_at, updated_at",
        )
        .in("status", [
          "submitted",
          "preconfirmed",
          "confirmed",
          "failed",
        ])
        .order("updated_at", { ascending: false })
        .limit(100),
    ]);

  // A failed read also produces empty arrays. Without this flag the page would
  // say "실패한 트랜잭션은 없습니다" and "등록된 컨트랙트가 없습니다" when the
  // truth is that it could not look.
  const readFailed = Boolean(contractsError || cursorsError || transactionsError);
  if (readFailed) {
    console.error("[admin-chain-reconciliation] failed to load the queues", {
      contractsError,
      cursorsError,
      transactionsError,
    });
  }
  const contractRows = contracts ?? [];
  const cursorRows = cursors ?? [];
  const transactionRows = transactions ?? [];
  const stalled = cursorRows.filter((cursor) => cursor.status === "failed");
  const waitingTransactions = transactionRows.filter((transaction) =>
    ["submitted", "preconfirmed"].includes(transaction.status),
  );
  const failedTransactions = transactionRows.filter(
    (transaction) => transaction.status === "failed",
  );

  return (
    <main>
      <div className="page section-shell">
        <div className="page-head">
          <div>
            <p className="eyebrow">관리자 · 체인 대사</p>
            <h1>체인 기록과 화면 값 맞추기</h1>
          </div>
          <p>
            GIWA에서 실제로 일어난 일과 GIDAN이 화면에 보여 주는 값이 어긋나지
            않았는지 확인합니다. 읽기가 멈추면 화면은 조용히 옛 상태를 보여
            줍니다.
          </p>
        </div>

        <div className="stack-lg">
          <div
            className={
              stalled.length > 0
                ? "next-action next-action-risk"
                : waitingTransactions.length > 0
                  ? "next-action next-action-wait"
                  : "next-action"
            }
          >
            <div>
              <span>지금 할 일</span>
              <strong>
                {stalled.length > 0
                  ? `동기화가 멈춘 컨트랙트 ${stalled.length}개 확인`
                  : waitingTransactions.length > 0
                    ? `블록 확정을 기다리는 거래 ${waitingTransactions.length}건`
                    : "새 이벤트 읽어 오기"}
              </strong>
              <p>
                {stalled.length > 0
                  ? "아래 실패 사유를 읽고 원인을 없앤 뒤 다시 실행하세요."
                  : "한 번 실행하면 마지막으로 읽은 블록 다음부터 이어서 읽습니다."}
              </p>
            </div>
            <form action={runOneIndexerBatch}>
              <button className="button" type="submit">
                이어서 한 번 읽기
              </button>
            </form>
          </div>

          {readFailed ? (
            <div className="notice notice-risk">
              <strong>대사 자료를 다 읽지 못했습니다.</strong>
              <p>
                아래 표가 비어 있어도 기록이 없다는 뜻은 아닙니다. 화면을 새로
                고치거나 서버 기록을 확인하세요.
              </p>
            </div>
          ) : null}

          {stalled.length > 0 ? (
            <div className="notice notice-risk">
              <strong>이벤트 읽기가 멈춘 컨트랙트가 있습니다.</strong>
              {stalled.map((cursor) => (
                <p key={cursor.id}>
                  {contractRows.find(
                    (contract) => contract.id === cursor.contract_id,
                  )?.name ?? "이름 없는 컨트랙트"}
                  : {cursor.failure_reason ?? "사유가 기록되지 않았습니다."}
                </p>
              ))}
            </div>
          ) : null}

          <div>
            <div className="section-head">
              <h2>컨트랙트별 읽은 위치</h2>
              <p>
                다음 블록은 아직 읽지 않은 첫 블록입니다.
              </p>
            </div>
            {contractRows.length === 0 ? (
              // The notice above already explains a failed read; saying
              // "등록된 컨트랙트가 없습니다" underneath would contradict it.
              contractsError ? null : (
                <div className="empty">
                  <h3>등록된 컨트랙트가 없습니다</h3>
                  <p>
                    배포 기록이 저장되기 전에는 읽어 올 이벤트도 없습니다.
                  </p>
                </div>
              )
            ) : (
              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>컨트랙트</th>
                      <th>주소</th>
                      <th>읽기 상태</th>
                      <th>다음 블록</th>
                      <th>Safe 블록</th>
                      <th>최종 블록</th>
                    </tr>
                  </thead>
                  <tbody>
                    {contractRows.map((contract) => {
                      const cursor = cursorRows.find(
                        (candidate) => candidate.contract_id === contract.id,
                      );
                      return (
                        <tr key={contract.id}>
                          <td>
                            {contract.name} {contract.version}
                            <div className="badge-row">
                              <span
                                className={
                                  contract.is_active
                                    ? "badge badge-chain"
                                    : "badge badge-off"
                                }
                              >
                                {contract.is_active
                                  ? "사용 중"
                                  : "쓰지 않음"}
                              </span>
                            </div>
                          </td>
                          <td>
                            <code>{contract.address}</code>
                            {contract.explorer_url ? (
                              <div>
                                <Link
                                  className="link"
                                  href={contract.explorer_url}
                                  target="_blank"
                                  rel="noreferrer"
                                >
                                  Explorer에서 확인
                                </Link>
                              </div>
                            ) : null}
                          </td>
                          {/* A failed cursor read leaves cursorRows empty, and
                              "아직 읽기 전" would then claim the indexer never
                              ran for this contract -- something this page
                              cannot know when it could not read the cursors. */}
                          <td>
                            {cursorsError ? (
                              <span className="badge badge-risk">
                                읽기 상태를 확인하지 못함
                              </span>
                            ) : (
                              <span
                                className={
                                  cursor
                                    ? CURSOR_STATUS_BADGES[cursor.status] ??
                                      "badge badge-off"
                                    : "badge badge-wait"
                                }
                              >
                                {cursor
                                  ? CURSOR_STATUS_LABELS[cursor.status] ??
                                    cursor.status
                                  : "아직 읽기 전"}
                              </span>
                            )}
                          </td>
                          <td>
                            {cursorsError
                              ? "확인 못 함"
                              : cursor?.next_block_number ??
                                (contract.deployed_block_number
                                  ? `배포 블록 ${contract.deployed_block_number}부터`
                                  : "기록 없음")}
                          </td>
                          <td>
                            {cursorsError
                              ? "확인 못 함"
                              : cursor?.last_safe_block_number ?? "아직 없음"}
                          </td>
                          <td>
                            {cursorsError
                              ? "확인 못 함"
                              : cursor?.last_finalized_block_number ??
                                "아직 없음"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div>
            <div className="section-head">
              <h2>최근 거래 기록</h2>
              <p>
                {transactionsError
                  ? "거래 기록을 읽지 못해 실패 건수를 셀 수 없습니다."
                  : failedTransactions.length > 0
                    ? `실패한 거래 ${failedTransactions.length}건이 있습니다.`
                    : "실패한 거래는 없습니다."}
              </p>
            </div>
            {transactionRows.length === 0 ? (
              transactionsError ? null : (
                <div className="empty">
                  <h3>기록된 거래가 없습니다</h3>
                  <p>
                    지갑에서 서명한 거래가 제출되면 여기에 쌓입니다.
                  </p>
                </div>
              )
            ) : (
              <div className="table-scroll">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>한 일</th>
                      <th>상태</th>
                      <th>거래 해시</th>
                      <th>마지막 변화</th>
                    </tr>
                  </thead>
                  <tbody>
                    {transactionRows.map((transaction) => (
                      <tr key={transaction.id}>
                        <td>{agreementActionLabel(transaction.action)}</td>
                        <td>
                          <span
                            className={
                              TRANSACTION_STATUS_BADGES[transaction.status] ??
                              "badge badge-off"
                            }
                          >
                            {transactionStatusLabel(transaction.status)}
                          </span>
                          {transaction.failure_reason ? (
                            <p className="field-hint">
                              {transaction.failure_reason}
                            </p>
                          ) : null}
                        </td>
                        <td>
                          {transaction.transaction_hash ? (
                            <code>{transaction.transaction_hash}</code>
                          ) : (
                            "해시가 기록되지 않았습니다"
                          )}
                        </td>
                        <td>{formatDate(transaction.updated_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}

async function runOneIndexerBatch() {
  "use server";

  const administrator = await getAdministrator();
  if (!administrator) return;
  const config = getGiwaRuntimeConfig();
  await runGiwaIndexer({
    admin: createSupabaseAdminClient(),
    client: createGiwaPublicClient(config),
    config,
  });
  revalidatePath("/admin/chain-reconciliation");
}

async function getAdministrator() {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const { data } = await supabase
    .from("users")
    .select("id")
    .eq("id", user.id)
    .eq("role", "admin")
    .maybeSingle();
  return data;
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("ko-KR", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}
