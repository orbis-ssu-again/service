"use client";

import { formatUnits, parseUnits } from "viem";
import { useState, type FormEvent } from "react";
import {
  GIWA_SEPOLIA_CHAIN_ID,
  GIWA_SEPOLIA_NETWORK_NAME,
} from "@/packages/blockchain/config";

type MilestoneDraft = {
  key: string;
  title: string;
  description: string;
  amountEth: string;
  dueAt: string;
  gracePeriodDays: number;
  reviewPeriodDays: number;
  acceptanceCriteria: string;
};

export function AgreementCreationForm() {
  const [milestones, setMilestones] = useState<MilestoneDraft[]>([
    emptyMilestone("initial"),
  ]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const milestoneTotal = milestones.reduce(
    (sum, milestone) => sum + toAmount(milestone.amountEth),
    0n,
  );

  async function createAgreement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    try {
      const form = new FormData(event.currentTarget);
      const response = await fetch("/api/agreements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceType: "open_rfp",
          developerListingId: null,
          title: form.get("title"),
          summary: form.get("summary"),
          repositoryUrl: form.get("repositoryUrl"),
          licenseSpdxId: form.get("licenseSpdxId"),
          giwaFeatureRequirements: String(
            form.get("giwaFeatureRequirements") ?? "",
          )
            .split(",")
            .map((value) => value.trim())
            .filter(Boolean),
          selectionDeadline: asIsoDate(form.get("selectionDeadline")),
          acceptanceDeadline: null,
          milestones: milestones.map((milestone) => ({
            ...milestone,
            dueAt: asIsoDate(milestone.dueAt),
          })),
        }),
      });
      const payload = (await response.json()) as {
        agreementId?: string;
        error?: string;
      };
      if (!response.ok || !payload.agreementId) {
        throw new Error(
          payload.error ?? "계약 조건을 저장하지 못했습니다.",
        );
      }
      window.location.assign(`/agreements/${payload.agreementId}`);
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "계약 조건을 저장하지 못했습니다.",
      );
      setBusy(false);
    }
  }

  function updateMilestone(
    index: number,
    patch: Partial<MilestoneDraft>,
  ) {
    setMilestones((current) =>
      current.map((milestone, candidate) =>
        candidate === index ? { ...milestone, ...patch } : milestone,
      ),
    );
  }

  return (
    <form className="panel form" onSubmit={createAgreement}>
      <div className="panel-head">
        <h2>작업 내용</h2>
        <p className="field-hint">지원자에게 그대로 공개됩니다.</p>
      </div>

      <label className="field">
        <span>제목</span>
        <input name="title" required maxLength={160} />
      </label>

      <label className="field">
        <span>풀어야 할 문제와 기대하는 결과</span>
        <textarea name="summary" required maxLength={4000} />
      </label>

      <label className="field">
        <span>공개 GitHub 저장소</span>
        <input
          name="repositoryUrl"
          type="url"
          required
          placeholder="https://github.com/org/repository"
        />
      </label>

      <div className="field-row">
        <label className="field">
          <span>SPDX 라이선스</span>
          <input
            name="licenseSpdxId"
            required
            maxLength={80}
            defaultValue="MIT"
          />
        </label>
        <div className="field">
          <label htmlFor="rfp-selection-deadline">선정 마감</label>
          <input
            id="rfp-selection-deadline"
            name="selectionDeadline"
            required
            type="datetime-local"
          />
          <p className="field-hint">
            이 날짜까지 선정하지 않으면, 마감이 지난 뒤 직접 환불을 신청할 수
            있습니다.
          </p>
        </div>
      </div>

      <p className="field-hint">
        선정 마감은 90일, 전체 기간은 365일, 검토 기간과 유예 기간은 각각 30일을
        넘을 수 없습니다.
      </p>

      <div className="field">
        <label htmlFor="giwa-feature-requirements">쓸 GIWA 기능</label>
        <input
          id="giwa-feature-requirements"
          name="giwaFeatureRequirements"
          required
          placeholder="Dojang, Flashblocks, Explorer"
        />
        <p className="field-hint">쉼표로 구분해 적습니다.</p>
      </div>

      {milestones.map((milestone, index) => (
        <fieldset className="field-group" key={milestone.key}>
          <legend>단계 {index + 1}</legend>

          <div className="form">
            <label className="field">
              <span>제목</span>
              <input
                required
                maxLength={160}
                value={milestone.title}
                onChange={(event) =>
                  updateMilestone(index, { title: event.target.value })
                }
              />
            </label>

            <label className="field">
              <span>설명</span>
              <textarea
                maxLength={4000}
                value={milestone.description}
                onChange={(event) =>
                  updateMilestone(index, {
                    description: event.target.value,
                  })
                }
              />
            </label>

            <label className="field">
              <span>이 단계에 걸린 금액 (테스트 ETH)</span>
              <input
                required
                inputMode="decimal"
                value={milestone.amountEth}
                onChange={(event) =>
                  updateMilestone(index, {
                    amountEth: event.target.value,
                  })
                }
                placeholder="0.01"
              />
            </label>

            <label className="field">
              <span>완료 기한</span>
              <input
                required
                type="datetime-local"
                value={milestone.dueAt}
                onChange={(event) =>
                  updateMilestone(index, { dueAt: event.target.value })
                }
              />
            </label>

            <div className="field-row">
              <label className="field">
                <span>기한 초과 유예 (일)</span>
                <input
                  required
                  type="number"
                  min={0}
                  max={30}
                  value={milestone.gracePeriodDays}
                  onChange={(event) =>
                    updateMilestone(index, {
                      gracePeriodDays: Number(event.target.value),
                    })
                  }
                />
              </label>

              <label className="field">
                <span>후원사 검토 기간 (일)</span>
                <input
                  required
                  type="number"
                  min={1}
                  max={30}
                  value={milestone.reviewPeriodDays}
                  onChange={(event) =>
                    updateMilestone(index, {
                      reviewPeriodDays: Number(event.target.value),
                    })
                  }
                />
              </label>
            </div>

            <label className="field">
              <span>완료 조건</span>
              <textarea
                required
                maxLength={4000}
                value={milestone.acceptanceCriteria}
                onChange={(event) =>
                  updateMilestone(index, {
                    acceptanceCriteria: event.target.value,
                  })
                }
              />
            </label>

            {milestones.length > 1 ? (
              <button
                className="link"
                type="button"
                onClick={() =>
                  setMilestones((current) =>
                    current.filter((_, candidate) => candidate !== index),
                  )
                }
              >
                이 단계 지우기
              </button>
            ) : null}
          </div>
        </fieldset>
      ))}

      {milestones.length < 5 ? (
        <button
          className="button button-secondary"
          type="button"
          onClick={() =>
            setMilestones((current) => [...current, emptyMilestone()])
          }
        >
          단계 추가
        </button>
      ) : (
        <p className="field-hint">단계는 최대 5개까지 만들 수 있습니다.</p>
      )}

      <dl className="facts">
        <div>
          <dt>네트워크</dt>
          <dd>
            {GIWA_SEPOLIA_NETWORK_NAME} · 체인 번호 {GIWA_SEPOLIA_CHAIN_ID}
          </dd>
        </div>
        <div>
          <dt>단계</dt>
          <dd>{milestones.length}단계</dd>
        </div>
        <div>
          <dt>금액</dt>
          <dd>{formatEth(milestoneTotal)}</dd>
        </div>
        <div>
          <dt>지금 움직이는 돈</dt>
          <dd>없음 · 조건만 저장합니다</dd>
        </div>
      </dl>

      <p className="field-hint">
        예치와 지갑 서명은 다음 계약 화면에서 합니다. 거기서 계약 주소와 금액을
        다시 확인한 뒤 전액을 한 번에 보냅니다.
      </p>

      <p className="notice notice-risk">
        예치한 금액은 개발자가 수락하면 계약 취소로는 돌려받을 수 없습니다.
        이후에는 단계별 승인·분쟁 결과에 따라서만 정산됩니다.
      </p>

      <button className="button" type="submit" disabled={busy}>
        {busy ? "저장 중…" : "조건 저장하고 계약 열기"}
      </button>

      {message ? (
        <p className="notice notice-risk" role="alert">
          {message}
        </p>
      ) : null}
    </form>
  );
}

function emptyMilestone(key = crypto.randomUUID()): MilestoneDraft {
  return {
    key,
    title: "",
    description: "",
    amountEth: "",
    dueAt: "",
    gracePeriodDays: 7,
    reviewPeriodDays: 7,
    acceptanceCriteria: "",
  };
}

function toAmount(value: string) {
  try {
    return parseUnits(value.replaceAll(",", ""), 18);
  } catch {
    return 0n;
  }
}

function formatEth(value: bigint) {
  const [integer, fraction] = formatUnits(value, 18).split(".");
  const localizedInteger = BigInt(integer).toLocaleString("ko-KR");
  return `${localizedInteger}${fraction ? `.${fraction}` : ""} ETH`;
}

function asIsoDate(value: FormDataEntryValue | string | null) {
  const parsed = new Date(String(value ?? ""));
  if (!Number.isFinite(parsed.getTime())) return "";
  return parsed.toISOString();
}
