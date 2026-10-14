"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  GIWA_SEPOLIA_CHAIN_ID,
  GIWA_SEPOLIA_EXPLORER_URL,
  GIWA_SEPOLIA_RPC_URL,
} from "@/packages/blockchain/config";
import { DEMO_MODE } from "@/packages/demo/config";
import { WalletTransactionPreview } from "./WalletTransactionPreview";

type EthereumProvider = {
  request(input: {
    method: string;
    params?: readonly unknown[] | object;
  }): Promise<unknown>;
};

type ActionOption = {
  action: string;
  label: string;
  milestoneIndex?: number;
  sourceRecordId?: string;
};

export type PreparedWalletTransaction = {
  transactionId: string;
  request: {
    from: string;
    to: string;
    data: string;
    value?: string;
    chainId: number;
  };
  preview: {
    network: string;
    contractAddress: string;
    contractVersion: string;
    action: string;
    callerAddress: string;
    counterpartyAddress: string | null;
    counterpartyName?: string | null;
    amountAtomic: string;
    expectedEvent: string;
  };
};

declare global {
  interface Window {
    ethereum?: EthereumProvider;
  }
}

/**
 * What the button does that its label cannot say in three words. Keyed by the
 * action so the note follows the button that is actually offered -- a footnote
 * for a button nobody sees would be an instruction for a door that is not there.
 */
const ACTION_NOTES: Record<string, string> = {
  expire_assignment:
    "수락 마감이 지났습니다. 취소하면 다른 지원자를 고를 수 있습니다.",
  mark_refundable:
    "선정 마감이 지나야 신청할 수 있습니다. 신청·확정·출금 3단계로 진행됩니다.",
  refund_payment:
    "확정하면 출금할 수 있는 금액이 됩니다. 지갑으로 보내려면 출금을 한 번 더 누릅니다.",
  withdraw_payment:
    "이 계약뿐 아니라 지금 이 지갑에 쌓인 금액이 한 번에 들어옵니다.",
  claim_review_timeout: "검토 기한이 지났습니다. 지금 청구할 수 있습니다.",
};

export function AgreementActionClient({
  agreementId,
  actions,
}: {
  agreementId: string;
  actions: ActionOption[];
}) {
  const [prepared, setPrepared] =
    useState<PreparedWalletTransaction | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [explorerUrl, setExplorerUrl] = useState<string | null>(null);
  const router = useRouter();
  // Only the confirm poll returning success may set this. Deriving it from
  // "prepared is gone and we are idle" would claim a block confirmation the
  // moment a user closes a request whose confirmation poll had already failed.
  const [confirmed, setConfirmed] = useState(false);

  async function prepare(option: ActionOption) {
    setBusy(true);
    setMessage(null);
    setExplorerUrl(null);
    setConfirmed(false);
    try {
      // Demo mode: no wallet signature. The server records the escrow event and
      // runs the same projection the indexer would, so the agreement advances
      // through the real state machine rather than having its state written.
      if (DEMO_MODE) {
        const demoResponse = await fetch(
          `/api/demo/agreements/${encodeURIComponent(agreementId)}/advance`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: option.action,
              milestoneIndex: option.milestoneIndex,
            }),
          },
        );
        const demoResult = (await demoResponse.json()) as { error?: string };
        if (!demoResponse.ok) {
          throw new Error(demoResult.error ?? "단계를 진행하지 못했습니다.");
        }
        setConfirmed(true);
        setMessage("처리했습니다.");
        router.refresh();
        return;
      }

      const response = await fetch(
        `/api/agreements/${encodeURIComponent(agreementId)}/actions/prepare`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(option),
        },
      );
      const payload = (await response.json()) as
        | PreparedWalletTransaction
        | { error?: string };
      if (!response.ok || !("transactionId" in payload)) {
        throw new Error(
          ("error" in payload && payload.error) ||
            "트랜잭션을 준비하지 못했습니다.",
        );
      }
      setPrepared(payload);
      setMessage(
        "아래 네트워크·주소·금액·예상 이벤트를 확인한 뒤 지갑에서 실행해 주세요.",
      );
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "트랜잭션을 준비하지 못했습니다.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function submitPrepared() {
    if (!prepared) return;
    setBusy(true);
    setMessage(null);
    try {
      const result = await executePreparedWalletTransaction(prepared, {
        onSubmitted(submitted) {
          // Publish the link as soon as the hash exists, not after confirmation.
          setExplorerUrl(submitted.explorerUrl);
          setMessage(
            submitted.status === "preconfirmed"
              ? "Flashblocks에서 사전확인되었습니다. 일반 블록 확정을 기다립니다."
              : "트랜잭션이 제출되었습니다. 일반 블록 확정을 기다립니다.",
          );
        },
      });
      setExplorerUrl(result.explorerUrl);
      setMessage(
        `블록 확정과 ${result.expectedEvent} 이벤트를 확인했습니다.`,
      );
      setPrepared(null);
      setConfirmed(true);
    } catch (error) {
      // explorerUrl is deliberately left alone. If the broadcast succeeded and
      // only the confirmation poll failed, that link is the user's only way back
      // to their transaction.
      setMessage(
        error instanceof Error
          ? error.message
          : "트랜잭션 실행 중 오류가 발생했습니다.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="panel stack">
      <div>
        <p className="eyebrow">지갑 작업</p>
        <h2 className="panel-title">지갑으로 실행하는 요청</h2>
        <p className="field-hint">
          요청 내용은 지금 체인 상태를 확인해 만들고, 서명은 여러분의 지갑에서만
          일어납니다.
        </p>
      </div>

      {actions.length ? (
        <>
          <div className="button-row">
            {actions.map((option) => (
              <button
                className={
                  option.action === "reject_assignment"
                    ? "button button-danger"
                    : "button button-secondary"
                }
                type="button"
                disabled={busy}
                key={`${option.action}:${option.milestoneIndex ?? ""}`}
                onClick={() => prepare(option)}
              >
                {option.label}
              </button>
            ))}
          </div>
          {actions
            .filter((option) => ACTION_NOTES[option.action])
            .map((option) => (
              <p
                className="field-hint"
                key={`note:${option.action}:${option.milestoneIndex ?? ""}`}
              >
                <strong>{option.label}</strong> ·{" "}
                {ACTION_NOTES[option.action]}
              </p>
            ))}
        </>
      ) : (
        <p className="field-hint">
          지금 이 계약에서 지갑으로 실행할 요청은 없습니다.
        </p>
      )}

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
        <WalletProgressSteps
          prepared={prepared}
          explorerUrl={explorerUrl}
          confirmed={confirmed}
        />
      ) : null}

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
            onClick={submitPrepared}
          >
            {busy ? "지갑 확인 중…" : "지갑 열어 서명하기"}
          </button>
          <button
            className="button button-secondary"
            type="button"
            disabled={busy}
            onClick={() => {
              setPrepared(null);
              setMessage("서명을 취소했습니다.");
            }}
          >
            서명하지 않고 닫기
          </button>
        </div>
      ) : null}
    </article>
  );
}

/**
 * Every chain write in GIDAN reads the same four steps, so the two signing
 * panels render this identical ladder. It only describes state that already
 * exists in the caller -- it starts nothing and decides nothing.
 */
export function WalletProgressSteps({
  prepared,
  explorerUrl,
  confirmed,
}: {
  prepared: PreparedWalletTransaction | null;
  explorerUrl: string | null;
  /**
   * True only after the confirm poll returned a receipt. It must never be
   * inferred from local state: a broadcast whose confirmation poll timed out
   * leaves an explorer link behind, and reading that as a confirmation would
   * put a solid on-chain badge on a transaction nobody has confirmed.
   */
  confirmed: boolean;
}) {
  const submitted = explorerUrl !== null;
  return (
    <ol className="steps">
      <li className="step" data-state={prepared || submitted ? "done" : "now"}>
        <span className="step-no">1</span>
        <div>
          <span className="step-title">확인</span>
          <p className="step-meta">보내는 내용을 확인합니다.</p>
        </div>
      </li>
      <li
        className="step"
        data-state={submitted ? "done" : prepared ? "now" : undefined}
      >
        <span className="step-no">2</span>
        <div>
          <span className="step-title">서명</span>
          <p className="step-meta">
            지갑에서 서명합니다. GIDAN은 개인키를 보관하지 않습니다.
          </p>
        </div>
      </li>
      <li className="step" data-state={submitted ? "done" : undefined}>
        <span className="step-no">3</span>
        <div>
          <span className="step-title">제출</span>
          <p className="step-meta">
            {submitted
              ? "블록에 올렸습니다."
              : "서명한 요청을 GIWA 네트워크로 보냅니다."}
          </p>
        </div>
      </li>
      <li
        className="step"
        data-state={confirmed ? "done" : submitted ? "now" : undefined}
      >
        <span className="step-no">4</span>
        <div>
          <span className="step-title">확정</span>
          <p className="step-meta">
            {confirmed
              ? "확정됐습니다."
              : "사전확인은 최종이 아닙니다. 일반 블록이 확정돼야 끝납니다."}
          </p>
        </div>
        {confirmed ? (
          <span className="badge badge-chain">블록 확정</span>
        ) : submitted ? (
          <span className="badge badge-wait">블록 확정 대기</span>
        ) : null}
      </li>
    </ol>
  );
}

export type SubmittedWalletTransaction = {
  status: string;
  transactionHash: string;
  explorerUrl: string;
};

export async function executePreparedWalletTransaction(
  prepared: PreparedWalletTransaction,
  callbacks: {
    /**
     * Fires the moment the server accepts the broadcast hash, before the
     * confirmation poll starts. Callers must surface the explorer link here and
     * keep it on failure: the poll can time out, and if the hash is only shown
     * after /confirm succeeds the user is left with a transaction that is on
     * chain and no way to find it.
     */
    onSubmitted?: (submitted: SubmittedWalletTransaction) => void;
  } = {},
) {
  const provider = window.ethereum;
  if (!provider) {
    throw new Error("EVM 호환 지갑을 찾지 못했습니다.");
  }
  await switchToGiwa(provider);
  const accounts = (await provider.request({
    method: "eth_requestAccounts",
  })) as string[];
  const activeAccount = accounts[0]?.toLowerCase();
  if (!activeAccount || activeAccount !== prepared.request.from.toLowerCase()) {
    throw new Error(
      "계약에 연결된 SIWE 지갑 계정으로 전환해 주세요.",
    );
  }

  let transactionHash: string;
  try {
    transactionHash = (await provider.request({
      method: "eth_sendTransaction",
      params: [
        {
          from: prepared.request.from,
          to: prepared.request.to,
          data: prepared.request.data,
          ...(prepared.request.value
            ? { value: prepared.request.value }
            : {}),
        },
      ],
    })) as string;
  } catch (error) {
    // Nothing reached the chain, so release the intent. Otherwise it stays at
    // 'wallet_confirming' forever and blocks every later attempt -- for
    // assign_developer the sponsor could never select a different applicant.
    await releasePreparedWalletTransaction(prepared.transactionId);
    throw error;
  }

  const submitted = await retryJsonRequest<{
    transactionId: string;
    status: string;
    explorerUrl: string;
  }>(
    `/api/chain/transactions/${encodeURIComponent(
      prepared.transactionId,
    )}/submitted`,
    { transactionHash },
    5,
    new Set([425]),
  );
  callbacks.onSubmitted?.({
    status: submitted.status,
    transactionHash,
    explorerUrl: submitted.explorerUrl,
  });

  return retryJsonRequest<{
    status: string;
    explorerUrl: string;
    expectedEvent: string;
  }>(
    `/api/chain/transactions/${encodeURIComponent(
      submitted.transactionId,
    )}/confirm`,
    {},
    30,
    new Set([425]),
  );
}

/**
 * Best effort. The user already saw the wallet error, so a failure here must not
 * replace it with a less useful one -- the server-side cancel is a cleanup, not
 * part of the user's action.
 */
async function releasePreparedWalletTransaction(transactionId: string) {
  try {
    await fetch(
      `/api/chain/transactions/${encodeURIComponent(transactionId)}/cancel`,
      { method: "POST", headers: { "Content-Type": "application/json" } },
    );
  } catch (error) {
    console.error(
      "[wallet] failed to release the declined wallet intent",
      error,
    );
  }
}

async function retryJsonRequest<T>(
  url: string,
  body: Record<string, unknown>,
  attempts: number,
  retryStatuses: Set<number>,
): Promise<T> {
  let lastMessage = "요청을 처리하지 못했습니다.";
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const payload = (await response.json()) as T & { error?: string };
    if (response.ok) return payload;
    lastMessage = payload.error ?? lastMessage;
    if (!retryStatuses.has(response.status)) {
      throw new Error(lastMessage);
    }
    await delay(1_000);
  }
  throw new Error(lastMessage);
}

async function switchToGiwa(provider: EthereumProvider) {
  const chainId = `0x${GIWA_SEPOLIA_CHAIN_ID.toString(16)}`;
  try {
    await provider.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId }],
    });
  } catch (error) {
    const code =
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      typeof error.code === "number"
        ? error.code
        : null;
    if (code !== 4902) throw error;
    await provider.request({
      method: "wallet_addEthereumChain",
      params: [
        {
          chainId,
          chainName: "GIWA Sepolia",
          nativeCurrency: {
            name: "Ether",
            symbol: "ETH",
            decimals: 18,
          },
          rpcUrls: [GIWA_SEPOLIA_RPC_URL],
          blockExplorerUrls: [GIWA_SEPOLIA_EXPLORER_URL],
        },
      ],
    });
  }
  if (
    (await provider.request({ method: "eth_chainId" })) !== chainId
  ) {
    throw new Error("GIWA Sepolia 네트워크로 전환해 주세요.");
  }
}

function delay(milliseconds: number) {
  return new Promise((resolve) => {
    window.setTimeout(resolve, milliseconds);
  });
}
