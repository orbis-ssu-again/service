"use client";

import { formatEther } from "viem";
import type { PreparedWalletTransaction } from "./AgreementActionClient";

/**
 * Everything a party must be able to check before signing, in one place.
 *
 * The three signing panels used to disagree about this: the evidence and
 * revision panels named no counterparty at all, and the Open RFP selection panel
 * showed only the developer wallet and the expected event -- no network, no
 * contract address, no amount. A sponsor could sign without knowing which chain
 * or which contract they were calling.
 */
export function WalletTransactionPreview({
  preview,
  request,
}: {
  preview: PreparedWalletTransaction["preview"];
  request?: PreparedWalletTransaction["request"];
}) {
  // Two different numbers, and showing the wrong one under "보내는 금액" is a
  // material misstatement on a signing screen. `request.value` is the ETH this
  // transaction actually carries -- non-zero only for fund_escrow.
  // `preview.amountAtomic` is the agreement's total, which the escrow uses for
  // context; approving a milestone sends nothing yet still reports the total.
  const sending = request?.value
    ? safeFormatEther(BigInt(request.value).toString())
    : "0";
  const total = safeFormatEther(preview.amountAtomic);
  // The wallet popup shows an ETH figure that looks exactly like real money, so
  // the last screen before the signature has to name the network for what it is.
  // Read from the value the server sent rather than assumed, so the badge stops
  // appearing on its own the day this contract is deployed somewhere else.
  const isTestnet = /sepolia|testnet/i.test(preview.network);

  return (
    <dl className="facts">
      <div>
        <dt>네트워크</dt>
        <dd>
          {preview.network}
          {isTestnet ? (
            <>
              {" "}
              <span className="badge badge-wait">테스트넷</span>
            </>
          ) : null}
        </dd>
      </div>
      <div>
        <dt>계약 주소</dt>
        <dd>
          {preview.contractVersion}
          <br />
          <code>{preview.contractAddress}</code>
        </dd>
      </div>
      <div>
        <dt>내 지갑</dt>
        <dd>
          <span className="addr">
            <code>{preview.callerAddress}</code>
          </span>
        </dd>
      </div>
      <div>
        <dt>상대방</dt>
        <dd>
          {preview.counterpartyAddress ? (
            <span className="addr">
              {preview.counterpartyName ? (
                <b>{preview.counterpartyName}</b>
              ) : null}
              <code>{preview.counterpartyAddress}</code>
            </span>
          ) : (
            "이 요청에는 상대방이 없습니다"
          )}
        </dd>
      </div>
      <div>
        <dt>보내는 금액</dt>
        <dd>
          {sending === null
            ? "확인 불가"
            : sending === "0"
              ? "0 ETH · 이 트랜잭션은 자금을 옮기지 않습니다"
              : `${sending} ETH`}
        </dd>
      </div>
      <div>
        <dt>계약 총액</dt>
        <dd>
          {total === null ? preview.amountAtomic : `${total} ETH`}
        </dd>
      </div>
      <div>
        <dt>기대하는 기록</dt>
        <dd>{preview.expectedEvent}</dd>
      </div>
    </dl>
  );
}

function safeFormatEther(amountAtomic: string) {
  try {
    return formatEther(BigInt(amountAtomic));
  } catch {
    // The server always sends a decimal string, but never render a crash if it
    // ever does not -- the caller falls back to the raw value.
    return null;
  }
}
