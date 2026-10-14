"use client";

import { useState } from "react";
import {
  executePreparedWalletTransaction,
  type PreparedWalletTransaction,
} from "@/app/agreements/[agreementId]/AgreementActionClient";
import { WalletTransactionPreview } from "@/app/agreements/[agreementId]/WalletTransactionPreview";

export function ApplicantSelectionClient({
  agreementId,
  applicationId,
}: {
  agreementId: string;
  applicationId: string;
}) {
  const [deadline, setDeadline] = useState("");
  const [prepared, setPrepared] =
    useState<PreparedWalletTransaction | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [explorerUrl, setExplorerUrl] = useState<string | null>(null);

  async function prepareSelection() {
    setBusy(true);
    setMessage(null);
    try {
      const parsed = new Date(deadline);
      if (!Number.isFinite(parsed.getTime())) {
        throw new Error("개발자 수락 마감을 선택해 주세요.");
      }
      const response = await fetch(
        `/api/agreements/${encodeURIComponent(agreementId)}/select`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            applicationId,
            acceptanceDeadline: parsed.toISOString(),
          }),
        },
      );
      const payload = (await response.json()) as
        | PreparedWalletTransaction
        | { error?: string };
      if (!response.ok || !("transactionId" in payload)) {
        throw new Error(
          ("error" in payload && payload.error) ||
            "선정을 준비하지 못했습니다.",
        );
      }
      setPrepared(payload);
      setMessage(
        "보내는 내용을 확인합니다. 아래 내용을 보고 지갑에서 서명해 주세요.",
      );
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "선정을 준비하지 못했습니다.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function executeSelection() {
    if (!prepared) return;
    setBusy(true);
    try {
      const result = await executePreparedWalletTransaction(prepared, {
        onSubmitted(submitted) {
          setExplorerUrl(submitted.explorerUrl);
          setMessage("블록에 올렸습니다. 확정을 기다리는 중입니다.");
        },
      });
      setPrepared(null);
      setExplorerUrl(result.explorerUrl);
      setMessage("확정됐습니다. 개발자에게 계약이 전달됐습니다.");
    } catch (error) {
      // Keep explorerUrl: a broadcast transaction the confirmation poll missed
      // still needs to be findable.
      setMessage(
        error instanceof Error
          ? error.message
          : "선정을 확정하지 못했습니다.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="disclosure">
      <summary>이 개발자 선정</summary>
      <div className="disclosure-body">
        <div className="field">
          <label htmlFor={`acceptance-deadline-${applicationId}`}>
            개발자 수락 마감
          </label>
          <input
            id={`acceptance-deadline-${applicationId}`}
            type="datetime-local"
            value={deadline}
            onChange={(event) => setDeadline(event.target.value)}
          />
          <p className="field-hint">
            이 시각까지 개발자가 수락하지 않으면 선정이 만료됩니다.
          </p>
        </div>

        <p className="field-hint">
          선정한 사실은 체인에 남습니다. 개발자가 거절하거나 수락 마감이 지나면
          다시 선정할 수 있습니다.
        </p>

        {!prepared ? (
          <button
            className="link"
            type="button"
            disabled={busy}
            onClick={prepareSelection}
          >
            {busy ? "준비하는 중…" : "보내는 내용 확인"}
          </button>
        ) : (
          <>
            <WalletTransactionPreview
            preview={prepared.preview}
            request={prepared.request}
          />
            <div className="button-row">
              <button
                className="button"
                type="button"
                disabled={busy}
                onClick={executeSelection}
              >
                {busy ? "지갑에서 서명을 기다리는 중" : "이 개발자 선정"}
              </button>
              <button
                className="link"
                type="button"
                disabled={busy}
                onClick={() => setPrepared(null)}
              >
                다시 고르기
              </button>
            </div>
          </>
        )}

        {message ? (
          <p className="field-hint" role="status">
            {message}
          </p>
        ) : null}

        {explorerUrl ? (
          <div className="tx-record">
            <span>체인에 기록된 사실</span>
            <a href={explorerUrl} target="_blank" rel="noreferrer">
              Explorer에서 확인 ↗
            </a>
          </div>
        ) : null}
      </div>
    </details>
  );
}
