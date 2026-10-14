"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

type EvidenceOption = {
  id: string;
  title: string;
  evidenceType: string;
};

const EVIDENCE_TYPE_LABELS: Record<string, string> = {
  statement: "진술",
  github: "GitHub 기록",
  document: "문서",
  timeline: "시간 순서 정리",
  other: "기타",
};

export function DisputeRedactionForm({
  disputeId,
  evidence,
}: {
  disputeId: string;
  evidence: EvidenceOption[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      // Capture the element now. React nulls event.currentTarget as soon as the
      // listener returns, which is at the first await below, so reading it after
      // one throws -- and the throw would be caught and shown as if the whole
      // submission had failed when it actually succeeded.
      const formElement = event.currentTarget;
      const form = new FormData(formElement);
      const response = await fetch(
        `/api/admin/disputes/${encodeURIComponent(
          disputeId,
        )}/redactions`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sourceEvidenceId: form.get("sourceEvidenceId"),
            evidenceType: form.get("evidenceType"),
            title: form.get("title"),
            redactedText: form.get("redactedText"),
          }),
        },
      );
      const payload = (await response.json()) as {
        error?: string;
        contentSha256?: string;
      };
      if (!response.ok) {
        throw new Error(
          payload.error ?? "가림 사본을 저장하지 못했습니다.",
        );
      }
      formElement.reset();
      setMessage(
        `가림 사본을 고정했습니다. 본문 지문 ${payload.contentSha256}`,
      );
      router.refresh();
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "가림 사본을 저장하지 못했습니다.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="form" onSubmit={submit}>
      <p className="field-hint">
        개인정보를 지운 사본만 모델에 전달됩니다. 이름과 연락처처럼 판단에
        필요 없는 내용을 직접 지운 텍스트만 넣으세요.
      </p>
      <div className="field-row">
        <label className="field">
          <span>어느 증거에서 옮겼나요</span>
          <select name="sourceEvidenceId" defaultValue="">
            <option value="">진술에서 직접 만듦</option>
            {evidence.map((item) => (
              <option key={item.id} value={item.id}>
                {EVIDENCE_TYPE_LABELS[item.evidenceType] ?? item.evidenceType}{" "}
                · {item.title}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>증거 유형</span>
          <select name="evidenceType" defaultValue="statement">
            <option value="statement">진술</option>
            <option value="github">GitHub 기록</option>
            <option value="document">문서</option>
            <option value="timeline">시간 순서 정리</option>
            <option value="other">기타</option>
          </select>
        </label>
      </div>
      <label className="field">
        <span>사본 제목</span>
        <input name="title" required maxLength={200} />
      </label>
      <label className="field">
        <span>가림 처리를 마친 본문</span>
        <textarea name="redactedText" required maxLength={20000} />
      </label>
      <div className="button-row">
        <button
          className="button button-secondary"
          type="submit"
          disabled={busy}
        >
          {busy ? "저장하는 중…" : "가림 사본 저장"}
        </button>
      </div>
      {message ? (
        <p className="field-hint" role="status">
          {message}
        </p>
      ) : null}
    </form>
  );
}
