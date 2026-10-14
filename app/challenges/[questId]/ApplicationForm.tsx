"use client";

import { useState, type FormEvent } from "react";

export function ApplicationForm({
  challengeQuestId,
}: {
  challengeQuestId: string;
}) {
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
      const response = await fetch("/api/applications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          challengeQuestId,
          proposal: form.get("proposal"),
          schedule: form.get("schedule"),
        }),
      });
      const payload = (await response.json()) as {
        applicationId?: string;
        error?: string;
      };
      if (!response.ok || !payload.applicationId) {
        throw new Error(payload.error ?? "지원서를 제출하지 못했습니다.");
      }
      setMessage("지원서를 제출했습니다.");
      formElement.reset();
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "지원서를 제출하지 못했습니다.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="panel form" onSubmit={submit}>
      <div className="field">
        <label htmlFor="application-proposal">문제 접근과 관련 경험</label>
        <textarea
          id="application-proposal"
          name="proposal"
          required
          minLength={20}
          maxLength={10000}
        />
        <p className="field-hint">
          어떻게 풀지, 그리고 비슷한 작업을 해 본 근거를 함께 적어 주세요.
        </p>
      </div>
      <div className="field">
        <label htmlFor="application-schedule">예상 일정과 연락 방법</label>
        <textarea
          id="application-schedule"
          name="schedule"
          required
          maxLength={4000}
        />
      </div>
      <p className="form-hint">
        제출할 때 대학생 자격과 확인된 지갑을 다시 확인합니다.
      </p>
      <div className="button-row">
        <button className="button" type="submit" disabled={busy}>
          {busy ? "제출 중" : "지원서 제출"}
        </button>
      </div>
      {message ? (
        <p className="form-hint" role="status">
          {message}
        </p>
      ) : null}
    </form>
  );
}
