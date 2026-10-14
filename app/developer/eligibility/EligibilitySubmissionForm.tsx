"use client";

import { useState, type FormEvent } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

const ALLOWED_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
]);

const SUCCESS_MESSAGE = "대학생 자격 검토 요청이 접수되었습니다.";

export function EligibilitySubmissionForm({
  userId,
  developerId,
  policyId,
  disabled,
}: {
  userId: string;
  developerId: string;
  policyId: string;
  disabled: boolean;
}) {
  const [message, setMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setMessage(null);

    try {
      // Capture the element now. React nulls event.currentTarget as soon as the
      // listener returns, which is at the first await below, so reading it after
      // one throws -- and the throw would be caught and shown as if the whole
      // submission had failed when it actually succeeded.
      const formElement = event.currentTarget;
      const form = new FormData(formElement);
      const file = form.get("evidence");
      const kind = String(form.get("kind") ?? "");
      const universityName = String(
        form.get("universityName") ?? "",
      ).trim();
      const graduationDate = String(
        form.get("graduationDate") ?? "",
      );

      if (
        !(file instanceof File) ||
        !ALLOWED_TYPES.has(file.type) ||
        file.size <= 0 ||
        file.size > 10 * 1024 * 1024
      ) {
        throw new Error(
          "10MB 이하 PDF, JPG 또는 PNG 증빙을 선택해 주세요.",
        );
      }

      if (
        !["student", "recent_graduate"].includes(kind) ||
        universityName.length < 1 ||
        universityName.length > 160 ||
        (kind === "recent_graduate" && !graduationDate)
      ) {
        throw new Error("학교와 자격 정보를 확인해 주세요.");
      }

      const extension =
        file.name.split(".").pop()?.toLowerCase().replace(/[^a-z0-9]/g, "") ||
        "bin";
      const storagePath = `${userId}/${crypto.randomUUID()}.${extension}`;
      const evidenceSha256 = await sha256(file);
      const supabase = createSupabaseBrowserClient();
      const { error: uploadError } = await supabase.storage
        .from("eligibility-evidence")
        .upload(storagePath, file, {
          cacheControl: "0",
          contentType: file.type,
          upsert: false,
        });
      if (uploadError) {
        throw new Error("비공개 증빙 파일을 업로드하지 못했습니다.");
      }

      const { error: insertError } = await supabase
        .from("developer_eligibility")
        .insert({
          developer_id: developerId,
          policy_id: policyId,
          eligibility_kind: kind,
          university_name: universityName,
          graduation_date:
            kind === "recent_graduate" ? graduationDate : null,
          evidence_path: storagePath,
          evidence_sha256: evidenceSha256,
        });
      if (insertError) {
        await supabase.storage
          .from("eligibility-evidence")
          .remove([storagePath]);
        throw new Error(
          "자격 신청을 저장하지 못했습니다. 기존 심사 중 신청을 확인해 주세요.",
        );
      }

      setMessage(SUCCESS_MESSAGE);
      formElement.reset();
    } catch (caught) {
      setMessage(
        caught instanceof Error
          ? caught.message
          : "자격 신청을 제출하지 못했습니다.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="panel" onSubmit={submit}>
      <h2 className="panel-title">대학생 자격 증빙</h2>
      <div className="form">
        <div className="field">
          <label htmlFor="eligibility-kind">자격 유형</label>
          <select id="eligibility-kind" name="kind" required disabled={disabled}>
            <option value="student">재학생</option>
            <option value="recent_graduate">최근 졸업생</option>
          </select>
          {/* 유효기간을 "1년"으로 뭉뚱그리지 않는다. 졸업자는 졸업일 기준이라
              졸업 11개월 뒤 승인되면 한 달만 유효하다. */}
          <p className="field-hint">
            재학생 — 승인일로부터 1년간 유효합니다.
          </p>
          <p className="field-hint">
            최근 졸업생 — 졸업일로부터 1년이 되는 날까지 유효합니다.
          </p>
        </div>

        <div className="field">
          <label htmlFor="eligibility-university">학교 이름</label>
          <input
            id="eligibility-university"
            name="universityName"
            required
            maxLength={160}
            disabled={disabled}
          />
        </div>

        <div className="field">
          <label htmlFor="eligibility-graduation">졸업일</label>
          <input
            id="eligibility-graduation"
            name="graduationDate"
            type="date"
            disabled={disabled}
          />
          <p className="field-hint">최근 졸업생을 고른 경우에만 채웁니다.</p>
        </div>

        <div className="field">
          <label htmlFor="eligibility-evidence">증빙 파일</label>
          <input
            id="eligibility-evidence"
            name="evidence"
            type="file"
            accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
            required
            disabled={disabled}
          />
          <p className="field-hint">PDF · JPG · PNG, 10MB 이하</p>
        </div>

        <p className="field-hint">
          제출한 증빙은 본인과 검토 담당자만 볼 수 있고, 체인에는 올라가지
          않습니다.
        </p>

        {message ? (
          message === SUCCESS_MESSAGE ? (
            <div className="notice notice-ok" role="status">
              <strong>{message}</strong>
              <p>검토 결과는 이 화면에서 확인할 수 있습니다.</p>
            </div>
          ) : (
            <p className="field-error" role="alert">
              {message}
            </p>
          )
        ) : null}

        <div className="button-row">
          <button
            className="button"
            type="submit"
            disabled={disabled || submitting}
          >
            {submitting ? "올리는 중…" : "증빙 제출"}
          </button>
        </div>
      </div>
    </form>
  );
}

async function sha256(file: File) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    await file.arrayBuffer(),
  );
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}
