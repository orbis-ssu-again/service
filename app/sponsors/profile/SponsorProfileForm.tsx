"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

type SponsorProfileFormProps = {
  initialCompanyName: string;
  initialContactEmail: string;
  initialOfficialDomain: string;
  initialRepresentativeName: string;
  initialEvidenceNote: string;
  verificationStatus:
    | "not_requested"
    | "pending"
    | "verified"
    | "rejected"
    // Still verified under the previously approved domain, with a new domain
    // waiting for review. Contracts keep working meanwhile.
    | "reverification_pending";
};

export function SponsorProfileForm({
  initialCompanyName,
  initialContactEmail,
  initialOfficialDomain,
  initialRepresentativeName,
  initialEvidenceNote,
  verificationStatus,
}: SponsorProfileFormProps) {
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setMessage(null);

    const form = new FormData(event.currentTarget);
    const companyName = String(form.get("companyName") ?? "").trim();
    const contactEmail = String(form.get("contactEmail") ?? "").trim();
    const officialDomain = String(
      form.get("officialDomain") ?? "",
    ).trim();
    const representativeName = String(
      form.get("representativeName") ?? "",
    ).trim();
    const evidenceNote = String(form.get("evidenceNote") ?? "").trim();

    try {
      const response = await fetch("/api/sponsors/profile", {
        body: JSON.stringify({
          companyName,
          contactEmail,
          officialDomain,
          representativeName,
          evidenceNote,
        }),
        headers: {
          "Content-Type": "application/json",
        },
        method: "PUT",
      });
      const payload = (await response.json()) as {
        error?: string;
        sponsor?: { id: string };
      };

      if (!response.ok || !payload.sponsor) {
        throw new Error(
          payload.error ?? "후원사 프로필을 저장하지 못했습니다.",
        );
      }

      setMessage("후원사 프로필과 확인 요청을 저장했습니다.");
      router.push("/sponsors/mypage");
      router.refresh();
    } catch (caught) {
      setMessage(
        caught instanceof Error
          ? caught.message
          : "후원사 프로필을 저장하지 못했습니다.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="panel form" onSubmit={submit}>
      <div className="panel-head">
        <h2>후원사 기본 정보</h2>
        <span className={verificationBadgeClassName(verificationStatus)} role="status">
          {verificationStatusLabel(verificationStatus)}
        </span>
      </div>

      <p className={verificationNoticeClassName(verificationStatus)}>
        {verificationNoticeText(verificationStatus)}
      </p>

      <label className="field">
        <span>회사·기관·팀 이름</span>
        <input
          autoComplete="organization"
          defaultValue={initialCompanyName}
          maxLength={120}
          name="companyName"
          required
        />
      </label>

      <label className="field">
        <span>연락 이메일</span>
        <input
          autoComplete="email"
          defaultValue={initialContactEmail}
          maxLength={254}
          name="contactEmail"
          placeholder="sponsor@example.com"
          required
          type="email"
        />
      </label>

      <div className="field">
        <label htmlFor="sponsor-official-domain">공식 도메인</label>
        <input
          autoComplete="url"
          defaultValue={initialOfficialDomain}
          id="sponsor-official-domain"
          maxLength={253}
          name="officialDomain"
          placeholder="example.com"
          required
        />
        <p className="field-hint">
          회사 홈페이지 주소만 적습니다. 확인은 이 도메인을 기준으로 합니다.
        </p>
      </div>

      <label className="field">
        <span>담당자 이름</span>
        <input
          autoComplete="name"
          defaultValue={initialRepresentativeName}
          maxLength={120}
          name="representativeName"
          required
        />
      </label>

      <div className="field">
        <label htmlFor="sponsor-evidence-note">
          도메인과 지갑을 누가 관리하는지
        </label>
        <textarea
          defaultValue={initialEvidenceNote}
          id="sponsor-evidence-note"
          maxLength={4000}
          minLength={10}
          name="evidenceNote"
          placeholder="공식 도메인과 담당자의 관계, 예치에 쓸 지갑의 관리 주체를 적어 주세요."
          required
        />
        <p className="field-hint">
          여기에 적은 내용은 관리자 확인에만 쓰이고 공개되지 않습니다.
        </p>
      </div>

      <button className="button" disabled={submitting} type="submit">
        {submitting ? "저장 중…" : "저장하고 확인 요청"}
      </button>

      {message ? (
        <p className="field-error" role="status">
          {message}
        </p>
      ) : null}
    </form>
  );
}

function verificationStatusLabel(
  status: SponsorProfileFormProps["verificationStatus"],
) {
  if (status === "verified") return "확인 완료";
  if (status === "reverification_pending") return "도메인 재확인 중";
  if (status === "pending") return "확인 중";
  if (status === "rejected") return "반려됨";
  return "확인 요청 전";
}

function verificationBadgeClassName(
  status: SponsorProfileFormProps["verificationStatus"],
) {
  if (status === "verified") return "badge badge-ok";
  if (status === "reverification_pending") return "badge badge-wait";
  if (status === "pending") return "badge badge-wait";
  if (status === "rejected") return "badge badge-risk";
  return "badge badge-off";
}

function verificationNoticeClassName(
  status: SponsorProfileFormProps["verificationStatus"],
) {
  if (status === "verified") return "notice notice-ok";
  if (status === "rejected") return "notice notice-risk";
  if (status === "reverification_pending") return "notice";
  if (status === "pending") return "notice";
  return "notice notice-plain";
}

function verificationNoticeText(
  status: SponsorProfileFormProps["verificationStatus"],
) {
  if (status === "verified") {
    return "후원사 확인이 끝났습니다. 지갑 연결까지 끝나면 계약을 만들 수 있습니다.";
  }
  if (status === "reverification_pending") {
    return "새 공식 도메인을 관리자가 확인하는 중입니다. 그동안은 기존 도메인으로 확인된 상태가 유지되고 계약도 그대로 만들 수 있습니다.";
  }
  if (status === "pending") {
    return "관리자가 확인하는 중입니다. 후원사 확인과 지갑 연결이 끝나야 계약을 만들 수 있습니다.";
  }
  if (status === "rejected") {
    return "확인이 반려되었습니다. 아래 내용을 고쳐 다시 요청해 주세요.";
  }
  return "이 프로필을 저장하면 확인 요청도 함께 접수됩니다.";
}
