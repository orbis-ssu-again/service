"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

type DeveloperOnboardingFormProps = {
  initialDisplayName: string;
};

const SUCCESS_MESSAGE = "개발자 프로필을 만들었습니다.";

export function DeveloperOnboardingForm({
  initialDisplayName,
}: DeveloperOnboardingFormProps) {
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setMessage(null);

    const form = new FormData(event.currentTarget);
    const displayName = String(form.get("displayName") ?? "").trim();
    const consentAcknowledged = form.get("consentAcknowledged") === "on";

    try {
      const response = await fetch("/api/developer/profile", {
        body: JSON.stringify({ displayName, consentAcknowledged }),
        headers: {
          "Content-Type": "application/json",
        },
        method: "PUT",
      });
      const payload = (await response.json()) as {
        error?: string;
        developer?: { id: string };
      };

      if (!response.ok || !payload.developer) {
        throw new Error(
          payload.error ?? "개발자 프로필을 저장하지 못했습니다.",
        );
      }

      setMessage(SUCCESS_MESSAGE);
      router.push("/developer/github");
      router.refresh();
    } catch (caught) {
      setMessage(
        caught instanceof Error
          ? caught.message
          : "개발자 프로필을 저장하지 못했습니다.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="panel" onSubmit={submit}>
      <h2 className="panel-title">개발자로 참여하기</h2>
      <div className="form">
        <div className="field">
          <label htmlFor="developer-display-name">활동 이름</label>
          <input
            autoComplete="nickname"
            defaultValue={initialDisplayName}
            id="developer-display-name"
            maxLength={80}
            minLength={2}
            name="displayName"
            required
            type="text"
          />
          <p className="field-hint">
            공개 프로필에서 누구나 볼 수 있는 이름입니다.
          </p>
        </div>

        <label className="checkbox-field">
          <input name="consentAcknowledged" required type="checkbox" />
          <span>
            개발자 프로필을 만드는 데 동의합니다. 무엇을 공개할지는 프로필 공개
            화면에서 따로 동의합니다.
          </span>
        </label>

        {message ? (
          message === SUCCESS_MESSAGE ? (
            <p className="field-hint" role="status">
              {message}
            </p>
          ) : (
            <p className="field-error" role="alert">
              {message}
            </p>
          )
        ) : null}

        <div className="button-row">
          <button className="button" disabled={submitting} type="submit">
            {submitting ? "저장 중…" : "개발자 프로필 만들기"}
          </button>
        </div>
      </div>
    </form>
  );
}
