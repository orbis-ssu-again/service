"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { TestnetNotice } from "@/app/components/TestnetNotice";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

// Must not contain newline characters — wallets reject multi-line statements.
const LOGIN_STATEMENT =
  "GIDAN에 이 지갑으로 로그인합니다. 이 서명은 트랜잭션을 전송하지 않으며 자산을 이동하지 않습니다.";

/**
 * Presence check only. The actual provider is resolved by auth-js, which calls
 * eth_requestAccounts, eth_chainId and personal_sign on window.ethereum itself.
 */
function hasInjectedWallet() {
  if (typeof window === "undefined") {
    return false;
  }

  const candidate = (window as { ethereum?: { request?: unknown } }).ethereum;
  return typeof candidate?.request === "function";
}

type WalletLoginClientProps = {
  nextPath: string;
};

export function WalletLoginClient({ nextPath }: WalletLoginClientProps) {
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function signIn() {
    setSubmitting(true);
    setMessage(null);

    if (!hasInjectedWallet()) {
      setMessage(
        "브라우저에서 MetaMask를 찾지 못했습니다. 확장 프로그램을 설치한 뒤 새로고침해 주세요.",
      );
      setSubmitting(false);
      return;
    }

    try {
      const supabase = createSupabaseBrowserClient();
      const { error } = await supabase.auth.signInWithWeb3({
        chain: "ethereum",
        statement: LOGIN_STATEMENT,
      });

      if (error) {
        throw error;
      }

      router.push(nextPath);
      router.refresh();
    } catch {
      setMessage("서명이 확인되지 않았습니다. 다시 시도해 주세요.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="panel stack">
      <TestnetNotice />
      {message ? (
        <div className="notice notice-risk" role="alert">
          {message}
        </div>
      ) : null}
      <button
        className="button button-block"
        disabled={submitting}
        onClick={signIn}
        type="button"
      >
        {submitting ? "지갑에서 서명을 기다리는 중" : "MetaMask로 서명"}
      </button>
    </div>
  );
}
