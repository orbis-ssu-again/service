"use client";

import { useState } from "react";

export function DisputeInsightButton({
  disputeId,
}: {
  disputeId: string;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function requestInsight() {
    setBusy(true);
    const response = await fetch(
      `/api/admin/disputes/${encodeURIComponent(disputeId)}/insight`,
      { method: "POST" },
    );
    const payload = (await response.json()) as {
      jobId?: string;
      error?: string;
    };
    setMessage(
      response.ok && payload.jobId
        ? "요약 작업을 맡겼습니다. 참고용이며, 지급은 사람이 정하고 Safe가 실행합니다."
        : payload.error ?? "요약 작업을 요청하지 못했습니다.",
    );
    setBusy(false);
  }

  return (
    <div className="stack">
      <div className="button-row">
        <button
          className="button button-secondary"
          type="button"
          disabled={busy}
          onClick={requestInsight}
        >
          {busy ? "요청하는 중…" : "가림 사본으로 요약 요청"}
        </button>
      </div>
      {message ? (
        <p className="field-hint" role="status">
          {message}
        </p>
      ) : null}
    </div>
  );
}
