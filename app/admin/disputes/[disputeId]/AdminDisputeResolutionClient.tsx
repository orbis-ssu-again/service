"use client";

import { useState, type FormEvent } from "react";
import { formatEther } from "viem";

export function AdminDisputeResolutionClient({
  disputeId,
  milestoneAmountAtomic,
}: {
  disputeId: string;
  milestoneAmountAtomic: string;
}) {
  const [payload, setPayload] = useState<{
    transactionId: string;
    resolutionHash: string;
    safeTransaction: Record<string, unknown>;
  } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [explorerUrl, setExplorerUrl] = useState<string | null>(null);

  async function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const form = new FormData(event.currentTarget);
      const response = await fetch(
        `/api/admin/disputes/${encodeURIComponent(
          disputeId,
        )}/resolution`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            developerAmountAtomic: form.get("developerAmountAtomic"),
            sponsorRefundAtomic: form.get("sponsorRefundAtomic"),
            rationale: form.get("rationale"),
          }),
        },
      );
      const result = (await response.json()) as {
        transactionId?: string;
        resolutionHash?: string;
        safeTransaction?: Record<string, unknown>;
        error?: string;
      };
      if (
        !response.ok ||
        !result.transactionId ||
        !result.resolutionHash ||
        !result.safeTransaction
      ) {
        throw new Error(
          result.error ?? "배분 제안을 만들지 못했습니다.",
        );
      }
      setPayload({
        transactionId: result.transactionId,
        resolutionHash: result.resolutionHash,
        safeTransaction: result.safeTransaction,
      });
      setMessage(
        "체인에서 실행 가능한 조건인지 확인했습니다. 아래 내용을 Safe에 그대로 올리고 정해진 수의 서명을 받으세요.",
      );
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "배분 제안을 만들지 못했습니다.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function copyPayload() {
    if (!payload) return;
    await navigator.clipboard.writeText(
      JSON.stringify(payload.safeTransaction, null, 2),
    );
    setMessage("Safe에 붙여넣을 내용을 복사했습니다.");
  }

  /**
   * Optional. The indexer binds a confirmed DisputeResolved to this intent by
   * resolutionHash on its own, so nothing here is required for correctness --
   * this only lets an operator confirm immediately instead of waiting for the
   * next indexer pass. The server re-verifies the hash against the stored
   * calldata either way.
   */
  async function reportExecution(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!payload) return;
    const form = new FormData(event.currentTarget);
    const transactionHash = String(form.get("transactionHash") ?? "").trim();
    if (!/^0x[0-9a-fA-F]{64}$/.test(transactionHash)) {
      setMessage("0x로 시작하는 66자 트랜잭션 해시를 입력해 주세요.");
      return;
    }

    setBusy(true);
    setMessage(null);
    try {
      const base = `/api/chain/transactions/${encodeURIComponent(
        payload.transactionId,
      )}`;
      const submitted = await postJson(`${base}/submitted`, {
        transactionHash,
      });
      setExplorerUrl(
        typeof submitted.explorerUrl === "string"
          ? submitted.explorerUrl
          : null,
      );
      setMessage("실행을 확인했습니다. 블록 확정을 기다립니다.");

      const confirmed = await postJson(`${base}/confirm`, {});
      if (typeof confirmed.explorerUrl === "string") {
        setExplorerUrl(confirmed.explorerUrl);
      }
      setMessage("정산이 체인에 확정됐습니다.");
    } catch (error) {
      // The explorer link is kept: if the Safe execution landed and only the
      // confirmation poll failed, that link is how the operator finds it.
      setMessage(
        error instanceof Error
          ? error.message
          : "Safe 실행을 확정하지 못했습니다.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel">
      <div className="panel-head">
        <h3>배분 금액 정하기</h3>
        <span className="badge badge-wait">서명 전 · 미확정</span>
      </div>
      <div className="stack">
        <dl className="facts">
          <div>
            <dt>이 단계 금액</dt>
            <dd>{formatEther(BigInt(milestoneAmountAtomic))} ETH</dd>
          </div>
          <div>
            <dt>최소 단위</dt>
            <dd>{milestoneAmountAtomic} wei</dd>
          </div>
        </dl>

        <form className="form" onSubmit={prepare}>
          <div className="field-row">
            <label className="field">
              <span>개발자 지급 (wei)</span>
              <input
                name="developerAmountAtomic"
                required
                inputMode="numeric"
                defaultValue="0"
              />
            </label>
            <label className="field">
              <span>후원사 환불 (wei)</span>
              <input
                name="sponsorRefundAtomic"
                required
                inputMode="numeric"
                defaultValue={milestoneAmountAtomic}
              />
            </label>
          </div>
          <p className="field-hint">
            두 금액의 합은 이 단계 금액과 같아야 합니다. 한쪽을 0으로 둘 수
            있습니다.
          </p>
          <label className="field">
            <span>이렇게 배분한 이유</span>
            <textarea name="rationale" required maxLength={20000} />
          </label>
          <p className="field-hint">
            여기 적은 내용은 정산 문서에 그대로 들어가고, 그 지문이 체인에
            남습니다.
          </p>
          <div className="button-row">
            <button className="button" type="submit" disabled={busy}>
              {busy ? "실행 조건 확인 중…" : "Safe 실행 준비"}
            </button>
          </div>
        </form>

        {payload ? (
          <div className="stack">
            <dl className="facts">
              <div>
                <dt>정산 문서 지문</dt>
                <dd>{payload.resolutionHash}</dd>
              </div>
            </dl>
            <div className="table-scroll">
              <pre>
                <code>
                  {JSON.stringify(payload.safeTransaction, null, 2)}
                </code>
              </pre>
            </div>
            <div className="button-row">
              <button
                className="button button-secondary"
                type="button"
                onClick={copyPayload}
              >
                Safe에 붙여넣을 내용 복사
              </button>
            </div>

            <details className="disclosure">
              <summary>실행 해시를 넣어 바로 확정하기 (선택)</summary>
              <div className="disclosure-body">
                <form className="form" onSubmit={reportExecution}>
                  <label className="field">
                    <span>Safe 실행 트랜잭션 해시</span>
                    <input
                      name="transactionHash"
                      inputMode="text"
                      placeholder="0x…"
                      spellCheck={false}
                    />
                  </label>
                  <p className="field-hint">
                    넣지 않아도 됩니다. GIDAN이 체인 기록을 스스로 찾아 이
                    제안과 연결합니다. 기다리지 않고 지금 확인하고 싶을 때만
                    쓰세요.
                  </p>
                  <div className="button-row">
                    <button
                      className="button button-secondary"
                      type="submit"
                      disabled={busy}
                    >
                      {busy ? "확인하는 중…" : "실행 해시로 확정"}
                    </button>
                  </div>
                </form>
              </div>
            </details>
          </div>
        ) : null}

        {message ? (
          <p className="field-hint" role="status">
            {message}
          </p>
        ) : null}
        {explorerUrl ? (
          <a
            className="link"
            href={explorerUrl}
            target="_blank"
            rel="noreferrer"
          >
            Explorer에서 확인
          </a>
        ) : null}
      </div>
    </div>
  );
}

async function postJson(url: string, body: Record<string, unknown>) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = (await response.json()) as Record<string, unknown> & {
    error?: string;
  };
  if (!response.ok) {
    throw new Error(payload.error ?? "요청을 처리하지 못했습니다.");
  }
  return payload;
}
