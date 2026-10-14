"use client";

import { useState } from "react";

const SUCCESS_MESSAGE = "지원서를 철회했습니다.";

export function ApplicationWithdrawButton({
  applicationId,
}: {
  applicationId: string;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function withdraw() {
    setBusy(true);
    const response = await fetch(
      `/api/applications/${encodeURIComponent(applicationId)}`,
      { method: "PATCH" },
    );
    const payload = (await response.json()) as {
      withdrawn?: boolean;
      error?: string;
    };
    setMessage(
      response.ok && payload.withdrawn
        ? SUCCESS_MESSAGE
        : payload.error ?? "지원서를 철회하지 못했습니다.",
    );
    setBusy(false);
  }

  return (
    <>
      <button
        className="button button-secondary button-small"
        type="button"
        disabled={busy}
        onClick={withdraw}
      >
        {busy ? "철회하는 중…" : "이 지원 철회"}
      </button>
      {message ? (
        message === SUCCESS_MESSAGE ? (
          <p className="record-meta" role="status">
            {message}
          </p>
        ) : (
          <p className="field-error" role="alert">
            {message}
          </p>
        )
      ) : null}
    </>
  );
}
