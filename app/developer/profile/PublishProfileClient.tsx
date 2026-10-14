"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { getAddress } from "viem";

type SubmissionOption = {
  id: string;
  commitSha: string;
  repositoryName: string;
};

const SUCCESS_MESSAGE = "개발자 프로필이 공개되었습니다.";

export function PublishProfileClient({
  submissions,
  walletAddress,
}: {
  submissions: SubmissionOption[];
  walletAddress: string | null;
}) {
  const [message, setMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setMessage(null);

    try {
      const form = new FormData(event.currentTarget);
      const response = await fetch("/api/developer/listing/publish", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          submissionId: form.get("submissionId"),
          headline: form.get("headline"),
          skills: String(form.get("skills") ?? "")
            .split(",")
            .map((skill) => skill.trim())
            .filter(Boolean),
          walletAddress,
          consent: form.get("consent") === "on",
          publishedFields: [
            "display_name",
            "github_username",
            "github_avatar_url",
            "repository",
            "commit_sha",
            "skills",
            "evaluation",
            "wallet_address",
            "wallet_name",
            "dojang_assurance",
          ],
        }),
      });
      const payload = (await response.json()) as {
        error?: string;
        published?: boolean;
      };
      setMessage(
        response.ok && payload.published
          ? SUCCESS_MESSAGE
          : payload.error ?? "프로필을 공개하지 못했습니다.",
      );
    } catch {
      setMessage("프로필 공개 요청을 전송하지 못했습니다.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className="panel" onSubmit={publish}>
      <h2 className="panel-title">공개할 평가와 소개</h2>
      <div className="form">
        {submissions.length === 0 ? (
          <div className="notice">
            <strong>공개할 수 있는 평가가 아직 없습니다.</strong>
            <p>
              <Link className="link" href="/developer/github">
                평가받을 커밋 고르러 가기
              </Link>
            </p>
          </div>
        ) : null}

        <div className="field">
          <label htmlFor="listing-submission">공개할 평가</label>
          <select
            id="listing-submission"
            name="submissionId"
            required
            disabled={submissions.length === 0}
          >
            {submissions.map((submission) => (
              <option key={submission.id} value={submission.id}>
                {submission.repositoryName} ·{" "}
                {submission.commitSha.slice(0, 7)}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="listing-headline">한 줄 소개</label>
          <input
            id="listing-headline"
            name="headline"
            required
            maxLength={160}
            placeholder="어떤 문제를 잘 푸는 개발자인지 적어 주세요."
          />
        </div>

        <div className="field">
          <label htmlFor="listing-skills">기술 태그</label>
          <input
            id="listing-skills"
            name="skills"
            maxLength={500}
            placeholder="TypeScript, Solidity, PostgreSQL"
          />
          <p className="field-hint">쉼표로 구분해 적습니다.</p>
        </div>

        <div>
          <dl className="facts">
            <div>
              <dt>공개 지갑</dt>
              <dd>
                {walletAddress
                  ? getAddress(walletAddress)
                  : "확인된 지갑 없음"}
              </dd>
            </div>
          </dl>
          <p className="field-hint">
            공개 직전에 지갑 확인을 다시 확인합니다.
          </p>
        </div>

        {/* 공개 대상은 후원사가 아니라 로그인하지 않은 누구나다. 동의 문구가
            실제 공개 범위보다 좁으면 동의서로서 문제가 된다. */}
        <label className="checkbox-field">
          <input name="consent" type="checkbox" required />
          <span>
            이름, 한 줄 소개, 기술 태그, GitHub 계정과 프로필 이미지, 고정한
            커밋과 저장소, 평가 점수·요약·평가 버전, 지갑 주소와 지갑 이름,
            지갑 확인 결과를 누구나 볼 수 있게 공개하는 데 동의합니다
          </span>
        </label>

        {message ? (
          message === SUCCESS_MESSAGE ? (
            <div className="notice notice-ok" role="status">
              <strong>{message}</strong>
              <p>
                <Link className="link" href="/developer">
                  개발자 홈에서 공개된 프로필 열기
                </Link>
              </p>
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
            disabled={
              submitting ||
              submissions.length === 0 ||
              !walletAddress
            }
          >
            {submitting ? "확인하는 중…" : "프로필 공개"}
          </button>
        </div>
      </div>
    </form>
  );
}
