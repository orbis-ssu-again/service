"use client";

import { useState, type FormEvent } from "react";
import {
  executePreparedWalletTransaction,
  WalletProgressSteps,
  type PreparedWalletTransaction,
} from "./AgreementActionClient";
import { WalletTransactionPreview } from "./WalletTransactionPreview";

type EvidenceAction = "submit_milestone" | "request_revision" | "open_dispute";

export function AgreementEvidenceClient({
  agreementId,
  milestoneIndex,
  latestSubmissionId,
  canSubmit,
  canRequestRevision,
  canDispute,
}: {
  agreementId: string;
  milestoneIndex: number;
  latestSubmissionId: string | null;
  canSubmit: boolean;
  canRequestRevision: boolean;
  canDispute: boolean;
}) {
  const [prepared, setPrepared] =
    useState<PreparedWalletTransaction | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [explorerUrl, setExplorerUrl] = useState<string | null>(null);
  // Set by the confirm poll and by nothing else -- see WalletProgressSteps.
  const [confirmed, setConfirmed] = useState(false);

  async function prepareEvidence(
    action: EvidenceAction,
    event: FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    setExplorerUrl(null);
    setConfirmed(false);
    try {
      const form = new FormData(event.currentTarget);
      const response = await fetch(
        `/api/agreements/${encodeURIComponent(
          agreementId,
        )}/actions/evidence`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action,
            milestoneIndex,
            repositoryUrl: form.get("repositoryUrl"),
            commitSha: form.get("commitSha"),
            pullRequestUrl: form.get("pullRequestUrl"),
            testEvidence: form.get("testEvidence"),
            documentationUrl: form.get("documentationUrl"),
            evaluationRequested:
              form.get("evaluationRequested") === "on",
            reason: form.get("reason"),
            submissionId: latestSubmissionId,
            statement: form.get("statement"),
            reasonCode: Number(form.get("reasonCode")),
          }),
        },
      );
      const payload = (await response.json()) as
        | PreparedWalletTransaction
        | { error?: string };
      if (!response.ok || !("transactionId" in payload)) {
        throw new Error(
          ("error" in payload && payload.error) ||
            "증거를 저장하지 못했습니다.",
        );
      }
      setPrepared(payload);
      setMessage(
        "제출한 내용을 고정하고 그 해시만 요청에 담았습니다. 아래 내용을 확인해 주세요.",
      );
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "증거 트랜잭션을 준비하지 못했습니다.",
      );
    } finally {
      setBusy(false);
    }
  }

  /**
   * The evidence row and its wallet intent already exist by the time this panel
   * renders -- the prepare request created both. Clearing local state alone
   * would leave them behind, and for a dispute that is not cosmetic: the row
   * keeps occupying its milestone's only live slot under
   * disputes_one_live_per_milestone_idx, so the milestone could never be
   * disputed again.
   */
  async function abandon() {
    const current = prepared;
    setPrepared(null);
    if (!current) return;
    try {
      await fetch(
        `/api/chain/transactions/${encodeURIComponent(
          current.transactionId,
        )}/cancel`,
        { method: "POST", headers: { "Content-Type": "application/json" } },
      );
      setMessage("서명을 취소했습니다.");
    } catch (error) {
      console.error("[evidence] failed to release the prepared intent", error);
      setMessage(
        "준비된 요청을 취소하지 못했습니다. 다시 시도해 주세요.",
      );
    }
  }

  async function execute() {
    if (!prepared) return;
    setBusy(true);
    try {
      const result = await executePreparedWalletTransaction(prepared, {
        onSubmitted(submitted) {
          setExplorerUrl(submitted.explorerUrl);
          setMessage(
            submitted.status === "preconfirmed"
              ? "Flashblocks 사전확인 후 일반 블록 확정을 기다립니다."
              : "제출 완료 후 일반 블록 확정을 기다립니다.",
          );
        },
      });
      setPrepared(null);
      setExplorerUrl(result.explorerUrl);
      setConfirmed(true);
      setMessage(
        `성공 영수증과 ${result.expectedEvent} 이벤트를 확인했습니다.`,
      );
    } catch (error) {
      // Keep explorerUrl so a confirmed-but-unpolled transaction stays findable.
      setMessage(
        error instanceof Error
          ? error.message
          : "트랜잭션을 확정하지 못했습니다.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      {canSubmit ? (
        <form
          className="panel form"
          onSubmit={(event) =>
            prepareEvidence("submit_milestone", event)
          }
        >
          <div>
            <p className="eyebrow">{milestoneIndex + 1}단계</p>
            <h2 className="panel-title">결과 제출</h2>
            <p className="field-hint">
              제출한 내용 자체는 체인에 올라가지 않고, 내용을 확인할 수 있는
              해시만 기록됩니다.
            </p>
          </div>
          <label className="field">
            <span>GitHub 저장소</span>
            <input
              name="repositoryUrl"
              type="url"
              required
              placeholder="https://github.com/org/repository"
            />
          </label>
          <label className="field">
            <span>커밋 SHA</span>
            <input
              name="commitSha"
              required
              minLength={40}
              maxLength={64}
              spellCheck={false}
            />
            <small className="field-hint">
              줄인 값이 아니라 40자 이상의 전체 SHA를 넣습니다.
            </small>
          </label>
          <label className="field">
            <span>Pull Request 주소 (선택)</span>
            <input name="pullRequestUrl" type="url" />
          </label>
          <label className="field">
            <span>테스트 근거 (선택)</span>
            <textarea name="testEvidence" maxLength={8000} />
          </label>
          <label className="field">
            <span>문서 주소 (선택)</span>
            <input name="documentationUrl" type="url" />
          </label>
          <label className="checkbox-field">
            <input name="evaluationRequested" type="checkbox" />
            <span>
              제출이 체인에 확정되면 이 커밋의 참고 평가를 요청합니다
            </span>
          </label>
          <p className="field-hint">승인 판단은 후원사가 합니다.</p>
          <div className="button-row">
            <button
              className="button button-secondary"
              type="submit"
              disabled={busy}
            >
              결과 저장하고 지갑 요청 만들기
            </button>
          </div>
        </form>
      ) : null}

      {canRequestRevision ? (
        <form
          className="panel form"
          onSubmit={(event) =>
            prepareEvidence("request_revision", event)
          }
        >
          <div>
            <p className="eyebrow">{milestoneIndex + 1}단계</p>
            <h2 className="panel-title">수정 요청</h2>
            <p className="field-hint">
              검토 기한 안에만 보낼 수 있습니다. 적은 사유 자체는 체인에
              올라가지 않고, 내용을 확인할 수 있는 해시만 기록됩니다.
            </p>
          </div>
          <label className="field">
            <span>무엇을 어떻게 고쳐야 하는지</span>
            <textarea name="reason" required maxLength={10000} />
          </label>
          <div className="button-row">
            <button
              className="button button-secondary"
              type="submit"
              disabled={busy}
            >
              사유 저장하고 지갑 요청 만들기
            </button>
          </div>
        </form>
      ) : null}

      {canDispute ? (
        <details className="disclosure">
          <summary>{milestoneIndex + 1}단계에 분쟁을 제기해야 한다면</summary>
          <div className="disclosure-body">
            <form
              className="form"
              onSubmit={(event) =>
                prepareEvidence("open_dispute", event)
              }
            >
              <p className="field-hint">
                관리자가 증거를 검토하고 Safe 승인으로 이 단계 금액을 개발자
                지급과 후원사 환불로 배분합니다. 한쪽에 전액이 갈 수도 있고,
                나머지 단계는 그대로 진행됩니다.
              </p>
              <label className="field">
                <span>사유 코드</span>
                <input
                  name="reasonCode"
                  type="number"
                  required
                  min={1}
                  max={255}
                  defaultValue={1}
                />
                <small className="field-hint">
                  분쟁 기록과 함께 체인에 남는 1~255 사이의 번호입니다.
                </small>
              </label>
              <label className="field">
                <span>사실관계와 요청 사항</span>
                <textarea name="statement" required maxLength={20000} />
              </label>
              <div className="button-row">
                <button
                  className="button button-danger"
                  type="submit"
                  disabled={busy}
                >
                  분쟁 기록하고 지갑 요청 만들기
                </button>
              </div>
            </form>
          </div>
        </details>
      ) : null}

      {message ? (
        <div className="notice notice-plain" role="status">
          {message}
        </div>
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

      {prepared || explorerUrl ? (
        <article className="panel stack">
          <div>
            <p className="eyebrow">지갑 서명</p>
            <h2 className="panel-title">
              {prepared
                ? "이 내용이 지갑에 그대로 나타납니다"
                : "요청 진행 상황"}
            </h2>
          </div>
          <WalletProgressSteps
            prepared={prepared}
            explorerUrl={explorerUrl}
            confirmed={confirmed}
          />
          {prepared ? (
            <WalletTransactionPreview
            preview={prepared.preview}
            request={prepared.request}
          />
          ) : null}
          {prepared ? (
            <div className="button-row">
              <button
                className="button"
                type="button"
                disabled={busy}
                onClick={execute}
              >
                지갑 열어 서명하기
              </button>
              <button
                className="button button-secondary"
                type="button"
                disabled={busy}
                onClick={abandon}
              >
                준비한 요청 취소
              </button>
            </div>
          ) : null}
        </article>
      ) : null}
    </div>
  );
}
