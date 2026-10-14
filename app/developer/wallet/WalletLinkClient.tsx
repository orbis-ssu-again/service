"use client";

import { useState } from "react";
import { TestnetNotice } from "@/app/components/TestnetNotice";
import {
  GIWA_SEPOLIA_CHAIN_ID,
  GIWA_SEPOLIA_EXPLORER_URL,
  GIWA_SEPOLIA_RPC_URL,
} from "@/packages/blockchain/config";

type EthereumProvider = {
  request(input: {
    method: string;
    params?: readonly unknown[] | object;
  }): Promise<unknown>;
};

type WalletAssurance = {
  address: string;
  primary: boolean;
  dojang: {
    isVerified: boolean;
    assurance: "testnet_faucet" | "upbit_korea";
    label: string;
    verifierAddress: string;
    attesterId: string;
    observedBlockNumber: string;
    checkedAt: string;
  };
  upId: {
    name: string;
    address: string;
    resolvedAt: string;
  } | null;
};

type LinkState =
  | "idle"
  | "switching"
  | "signing"
  | "verifying"
  | "checking"
  | "done"
  | "error";

// 확인 → 서명 → 제출 → 확정. The four states below are the same four steps the
// screen draws, in the order the flow walks them.
const STEP_STATES: LinkState[] = [
  "switching",
  "signing",
  "verifying",
  "checking",
];

const STEPS = [
  {
    meta: `GIWA Sepolia(체인 ID ${GIWA_SEPOLIA_CHAIN_ID})로 전환하고 계정을 고릅니다.`,
    title: "네트워크 확인",
  },
  {
    meta: "GIDAN이 만든 일회용 메시지에 서명합니다. 자금은 움직이지 않습니다.",
    title: "지갑 서명",
  },
  {
    meta: "서명을 GIDAN에 제출해 이 지갑이 내 계정임을 기록합니다.",
    title: "소유권 제출",
  },
  {
    meta: "현재 블록의 지갑 확인 결과와 up.id 이름을 읽습니다.",
    title: "온체인 확인",
  },
];

/**
 * 화면에는 "Dojang"을 노출하지 않는다. 기본 설정(`testnet_faucet`)은 테스트넷
 * Faucet 확인이라 신원 확인이 아니고, `upbit_korea`일 때만 신원확인이라 부른다.
 */
function assuranceBadgeLabel(
  assurance: WalletAssurance["dojang"],
): string {
  if (!assurance.isVerified) return "지갑 확인 필요";
  return assurance.assurance === "upbit_korea"
    ? "신원확인된 지갑"
    : "테스트 지갑 확인됨";
}

function assuranceFootnote(assurance: WalletAssurance["dojang"] | null) {
  if (assurance?.assurance === "upbit_korea") {
    return "신원확인된 지갑입니다. 대학생 자격 검증과는 별개입니다.";
  }
  return "테스트넷 Faucet 확인입니다. 실제 신원 확인이 아니며 대학생 자격과도 별개입니다.";
}

declare global {
  interface Window {
    ethereum?: EthereumProvider;
  }
}

export function WalletLinkClient() {
  const [state, setState] = useState<LinkState>("idle");
  const [error, setError] = useState<string | null>(null);
  const [assurance, setAssurance] =
    useState<WalletAssurance | null>(null);

  const isBusy = !["idle", "done", "error"].includes(state);

  async function linkWallet() {
    setError(null);
    setAssurance(null);

    try {
      const provider = window.ethereum;
      if (!provider) {
        throw new Error(
          "EVM 지갑을 찾지 못했습니다. MetaMask 등 호환 지갑을 설치해 주세요.",
        );
      }

      setState("switching");
      await switchToGiwa(provider);
      const accounts = (await provider.request({
        method: "eth_requestAccounts",
      })) as string[];
      const address = accounts[0];
      if (!address) {
        throw new Error("지갑 계정을 선택해 주세요.");
      }

      const nonceResponse = await fetch("/api/auth/wallet/nonce", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ address }),
      });
      const noncePayload = (await nonceResponse.json()) as {
        nonceId?: string;
        message?: string;
        error?: string;
      };
      if (
        !nonceResponse.ok ||
        !noncePayload.nonceId ||
        !noncePayload.message
      ) {
        throw new Error(
          noncePayload.error ?? "지갑 서명 요청을 만들지 못했습니다.",
        );
      }

      setState("signing");
      const signature = (await provider.request({
        method: "personal_sign",
        params: [noncePayload.message, address],
      })) as string;

      setState("verifying");
      const verifyResponse = await fetch("/api/auth/wallet/verify", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          nonceId: noncePayload.nonceId,
          message: noncePayload.message,
          signature,
        }),
      });
      const verifyPayload = (await verifyResponse.json()) as {
        address?: string;
        error?: string;
      };
      if (!verifyResponse.ok || !verifyPayload.address) {
        throw new Error(
          verifyPayload.error ?? "지갑 소유권을 확인하지 못했습니다.",
        );
      }

      setState("checking");
      const assuranceResponse = await fetch(
        `/api/auth/wallet/assurance?address=${encodeURIComponent(
          verifyPayload.address,
        )}`,
        {
          cache: "no-store",
        },
      );
      const assurancePayload =
        (await assuranceResponse.json()) as WalletAssurance & {
          error?: string;
        };
      if (!assuranceResponse.ok) {
        throw new Error(
          assurancePayload.error ?? "지갑 확인 결과를 읽지 못했습니다.",
        );
      }

      setAssurance(assurancePayload);
      setState("done");
    } catch (caught) {
      setState("error");
      setError(
        caught instanceof Error
          ? caught.message
          : "지갑 연결 중 오류가 발생했습니다.",
      );
    }
  }

  const activeIndex = STEP_STATES.indexOf(state);

  return (
    <div className="stack">
      <TestnetNotice />

      <div className="panel">
        <div className="stack">
          <div>
            <h2 className="panel-title">지갑 소유권 확인</h2>
            <p className="field-hint">
              서명 한 번으로 지갑이 내 것임을 확인합니다. 트랜잭션은 발생하지
              않습니다.
            </p>
          </div>

          <ol className="steps">
            {STEPS.map((step, index) => (
              <li
                className="step"
                data-state={stepState(state, activeIndex, index)}
                key={step.title}
              >
                <span className="step-no">{index + 1}</span>
                <div>
                  <div className="step-title">{step.title}</div>
                  <p className="step-meta">{step.meta}</p>
                </div>
              </li>
            ))}
          </ol>

          {error ? (
            <div className="notice notice-risk" role="alert">
              <strong>지갑을 확인하지 못했습니다.</strong>
              <p>{error}</p>
            </div>
          ) : null}

          <p className="field-hint">
            확인된 지갑만 계약을 수락할 수 있습니다. 대학생 자격 검증과는
            별개로 확인합니다.
          </p>

          <div className="button-row">
            <button
              className="button"
              type="button"
              disabled={isBusy}
              onClick={linkWallet}
            >
              {stateLabel(state)}
            </button>
          </div>
        </div>
      </div>

      <div className="panel">
        <div className="panel-head">
          <h2>지갑 확인</h2>
          {assurance ? (
            <span
              className={
                assurance.dojang.isVerified
                  ? "badge badge-ok"
                  : "badge badge-wait"
              }
            >
              {assuranceBadgeLabel(assurance.dojang)}
            </span>
          ) : (
            <span className="badge badge-off">확인 전</span>
          )}
        </div>
        <div className="stack">
          {assurance ? (
            <>
              <span className="addr">
                <b>{assurance.upId?.name ?? "up.id 이름 없음"}</b>
                <code>{assurance.address}</code>
              </span>
              <dl className="facts">
                <div>
                  <dt>확인 블록</dt>
                  <dd>{assurance.dojang.observedBlockNumber}</dd>
                </div>
                <div>
                  <dt>확인 시각</dt>
                  <dd>
                    {new Date(assurance.dojang.checkedAt).toLocaleString(
                      "ko-KR",
                    )}
                  </dd>
                </div>
                <div>
                  <dt>기본 지갑</dt>
                  <dd>{assurance.primary ? "예" : "아니오"}</dd>
                </div>
              </dl>
            </>
          ) : (
            <p className="field-hint">
              지갑을 확인하면 그 시점 블록의 확인 결과와 up.id 이름을 여기에
              적습니다.
            </p>
          )}

          <p className="field-hint">
            {assuranceFootnote(assurance?.dojang ?? null)}
          </p>
        </div>
      </div>
    </div>
  );
}

function stepState(
  state: LinkState,
  activeIndex: number,
  index: number,
): "done" | "now" | undefined {
  if (state === "done") return "done";
  if (state === "error") return undefined;
  if (activeIndex < 0) return index === 0 ? "now" : undefined;
  if (index < activeIndex) return "done";
  return index === activeIndex ? "now" : undefined;
}

async function switchToGiwa(provider: EthereumProvider) {
  const chainIdHex = `0x${GIWA_SEPOLIA_CHAIN_ID.toString(16)}`;

  try {
    await provider.request({
      method: "wallet_switchEthereumChain",
      params: [{ chainId: chainIdHex }],
    });
  } catch (caught) {
    const code =
      typeof caught === "object" &&
      caught !== null &&
      "code" in caught &&
      typeof caught.code === "number"
        ? caught.code
        : null;

    if (code !== 4902) {
      throw caught;
    }

    await provider.request({
      method: "wallet_addEthereumChain",
      params: [
        {
          chainId: chainIdHex,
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

  const activeChainId = await provider.request({
    method: "eth_chainId",
  });
  if (activeChainId !== chainIdHex) {
    throw new Error("GIWA Sepolia 네트워크로 전환해 주세요.");
  }
}

function stateLabel(state: LinkState) {
  switch (state) {
    case "switching":
      return "네트워크 확인 중…";
    case "signing":
      return "지갑에서 서명해 주세요";
    case "verifying":
      return "서명 검증 중…";
    case "checking":
      return "지갑 확인 중…";
    case "done":
      return "다시 확인";
    case "error":
      return "다시 시도";
    default:
      return "지갑 서명";
  }
}
