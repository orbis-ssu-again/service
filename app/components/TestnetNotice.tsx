import Link from "next/link";
import {
  GIWA_SEPOLIA_CHAIN_ID,
  GIWA_SEPOLIA_EXPLORER_URL,
  GIWA_SEPOLIA_FAUCET_URL,
  GIWA_SEPOLIA_NETWORK_NAME,
} from "@/packages/blockchain/config";

/**
 * GIDAN runs on a public test network. Every screen on the path to a signature
 * has to say so, because the wallet popup shows an ETH amount that looks exactly
 * like real money. Without this a sponsor can reach the fund_escrow signature
 * believing actual value is at stake.
 */
export function TestnetNotice() {
  return (
    <div className="notice">
      <strong>테스트넷입니다. 이 ETH에는 가치가 없습니다</strong>
      <p>
        실제 자금은 움직이지 않습니다. 테스트 ETH는 Faucet에서 무료로 받습니다.
      </p>
      <p>
        {GIWA_SEPOLIA_NETWORK_NAME} 테스트넷 · 체인 번호{" "}
        {GIWA_SEPOLIA_CHAIN_ID}
      </p>
      <p>
        <Link href={GIWA_SEPOLIA_FAUCET_URL} target="_blank" rel="noreferrer">
          Faucet 열기 ↗
        </Link>
        {" · "}
        <Link href={GIWA_SEPOLIA_EXPLORER_URL} target="_blank" rel="noreferrer">
          블록 탐색기 열기 ↗
        </Link>
      </p>
    </div>
  );
}
