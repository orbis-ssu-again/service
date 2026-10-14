"use client";

import Link from "next/link";
import { useState } from "react";
import { agreementStateLabel, sourceTypeLabel } from "@/packages/domain/labels";
import { DraftOfferLauncher } from "./DraftOfferLauncher";

type SponsorDashboardAgreement = {
  approvedAmountEth: string;
  counterparty: string;
  createdAt: string;
  detailHref: string;
  id: string;
  nextAction: string;
  sourceType: "direct_offer" | "open_rfp";
  state: string;
  title: string;
  totalAmountEth: string;
};

type SponsorDashboardProfile = {
  company_name: string;
  contact_email: string | null;
  is_verified: boolean;
  logo_url: string | null;
};

type SponsorMypageDashboardProps = {
  agreements: SponsorDashboardAgreement[];
  sponsor: SponsorDashboardProfile;
};

/**
 * 계약 상태 아홉 개를 빠짐없이 덮는다. 네 버킷으로 묶었을 때는 `failed`가 갈
 * 곳이 없어 목록에서 사라졌고, 환불과 정산이 한 덩어리로 보였다.
 */
const stateFilters = [
  {
    key: "setup",
    label: "준비",
    states: ["draft", "funding_submitted"],
  },
  {
    key: "selection",
    label: "선정",
    states: ["funded_unassigned", "assigned"],
  },
  {
    key: "active",
    label: "진행",
    states: ["active"],
  },
  {
    key: "settled",
    label: "정산",
    states: ["completed"],
  },
  {
    key: "refund",
    label: "환불",
    states: ["refundable", "refunded"],
  },
  {
    key: "failed",
    label: "실패",
    states: ["failed"],
  },
] as const;

export function SponsorMypageDashboard({
  agreements,
  sponsor,
}: SponsorMypageDashboardProps) {
  const [filter, setFilter] = useState<string | null>(null);
  const selectedFilter = stateFilters.find((item) => item.key === filter);
  const actionRequired = agreements.filter((agreement) =>
    [
      "draft",
      "funded_unassigned",
      "refundable",
    ].includes(agreement.state),
  );
  // 위 "지금 처리할 계약"에 이미 나온 건은 빼야 아래 목록이 "나머지"가 된다.
  const restAgreements = agreements.filter(
    (agreement) => !actionRequired.includes(agreement),
  );
  const visibleAgreements = selectedFilter
    ? agreements.filter((agreement) =>
        selectedFilter.states.includes(agreement.state as never),
      )
    : restAgreements.slice(0, 6);
  const totalSponsoredAmount = agreements.reduce(
    (sum, agreement) => sum + toNumber(agreement.totalAmountEth),
    0,
  );
  const approvedAmount = agreements.reduce(
    (sum, agreement) => sum + toNumber(agreement.approvedAmountEth),
    0,
  );
  const remainingAmount = totalSponsoredAmount - approvedAmount;
  const [leadAgreement, ...remainingActionRequired] = actionRequired;

  return (
    <div className="page section-shell">
      <div className="page-head page-head-row">
        <div className="stack">
          <div>
            <p className="eyebrow">후원 현황</p>
            <h1>{sponsor.company_name}</h1>
          </div>
          <div className="badge-row">
            <span
              className={
                sponsor.is_verified ? "badge badge-ok" : "badge badge-wait"
              }
            >
              {sponsor.is_verified ? "확인 완료" : "확인 대기"}
            </span>
          </div>
          <div className="button-row">
            <Link className="link" href="/sponsors/agreements">
              전체 계약 보기
            </Link>
            <Link className="link" href="/sponsors/agreements/new">
              공개 모집 만들기
            </Link>
            <Link className="link" href="/sponsors/profile">
              회사 정보 고치기
            </Link>
          </div>
        </div>
        <DraftOfferLauncher />
      </div>

      <div className="stack-lg">
        {!sponsor.is_verified ? (
          <p className="notice">
            후원사 확인과 지갑 연결이 끝나야 계약을 만들 수 있습니다.{" "}
            <Link href="/sponsors/profile">확인 요청 상태 보기</Link>
          </p>
        ) : null}

        <section className="stack">
          <div className="section-head">
            <h2>지금 처리할 계약</h2>
            <p>후원사가 움직여야 다음 단계로 넘어갑니다.</p>
          </div>

          {agreements.length === 0 ? (
            <div className="empty">
              <h3>아직 만든 계약이 없습니다</h3>
              <p>개발자를 골라 제안하거나, 공개로 모집할 수 있습니다.</p>
              <Link className="link" href="/developers">
                개발자 둘러보기
              </Link>
            </div>
          ) : leadAgreement ? (
            <>
              <div className="next-action">
                <div>
                  <span>지금 할 일</span>
                  <strong>{leadAgreement.nextAction}</strong>
                  <p>{leadAgreement.title}</p>
                </div>
                <Link
                  className="button button-secondary"
                  href={leadAgreement.detailHref}
                >
                  이 계약 열기
                </Link>
              </div>

              {remainingActionRequired.length ? (
                <div className="record-list">
                  {remainingActionRequired.map((agreement) => (
                    <Link
                      className="record"
                      href={agreement.detailHref}
                      key={agreement.id}
                    >
                      <div className="record-main">
                        <h3 className="record-title">{agreement.title}</h3>
                        <p className="record-meta">
                          지금 할 일 · <strong>{agreement.nextAction}</strong>
                        </p>
                        <p className="record-meta">
                          {sourceTypeLabel(agreement.sourceType)} ·{" "}
                          {agreement.counterparty}
                        </p>
                      </div>
                      <div className="record-side">
                        <span className={stateBadgeClassName(agreement.state)}>
                          {agreementStateLabel(agreement.state)}
                        </span>
                        <span className="record-amount">
                          {formatEth(agreement.totalAmountEth)}
                        </span>
                      </div>
                    </Link>
                  ))}
                </div>
              ) : null}
            </>
          ) : (
            <div className="next-action next-action-wait">
              <div>
                <span>기다리는 중</span>
                <strong>개발자 응답 대기</strong>
                <p>
                  개발자가 수락하거나 결과를 제출하면 여기에 다시 나타납니다.
                </p>
              </div>
            </div>
          )}
        </section>

        {agreements.length ? (
          <section className="stack">
            <div className="section-head">
              <h2>나머지 계약</h2>
              <p>
                {selectedFilter
                  ? `${selectedFilter.label} 상태만 보는 중입니다.`
                  : `최근에 만든 ${visibleAgreements.length}건입니다.`}
              </p>
            </div>

            <div className="filters">
              <button
                aria-pressed={filter === null}
                className="chip"
                data-selected={filter === null}
                onClick={() => setFilter(null)}
                type="button"
              >
                전체 <b>{agreements.length}</b>
              </button>
              {stateFilters.map((item) => {
                const count = agreements.filter((agreement) =>
                  item.states.includes(agreement.state as never),
                ).length;
                const isSelected = filter === item.key;
                return (
                  <button
                    aria-pressed={isSelected}
                    className="chip"
                    data-selected={isSelected}
                    key={item.key}
                    onClick={() => setFilter(isSelected ? null : item.key)}
                    type="button"
                  >
                    {item.label} <b>{count}</b>
                  </button>
                );
              })}
            </div>

            {visibleAgreements.length ? (
              <div className="record-list">
                {visibleAgreements.map((agreement) => (
                  <Link
                    className="record"
                    href={agreement.detailHref}
                    key={agreement.id}
                  >
                    <div className="record-main">
                      <h3 className="record-title">{agreement.title}</h3>
                      <p className="record-meta">
                        {sourceTypeLabel(agreement.sourceType)} ·{" "}
                        {agreement.counterparty} ·{" "}
                        {new Date(agreement.createdAt).toLocaleDateString(
                          "ko-KR",
                        )}{" "}
                        생성
                      </p>
                    </div>
                    <div className="record-side">
                      <span className={stateBadgeClassName(agreement.state)}>
                        {agreementStateLabel(agreement.state)}
                      </span>
                      <span className="record-amount">
                        {formatEth(agreement.totalAmountEth)}
                      </span>
                    </div>
                  </Link>
                ))}
              </div>
            ) : (
              <div className="empty">
                <h3>
                  {selectedFilter
                    ? "이 상태의 계약이 없습니다"
                    : "나머지 계약이 없습니다"}
                </h3>
                <p>
                  {selectedFilter
                    ? "다른 상태를 눌러 보세요."
                    : "만든 계약이 모두 위에 있습니다."}
                </p>
              </div>
            )}

            {!filter && agreements.length > visibleAgreements.length ? (
              <Link className="link" href="/sponsors/agreements">
                전체 {agreements.length}건 보기
              </Link>
            ) : null}
          </section>
        ) : null}

        {agreements.length ? (
          <section className="stack">
            <div className="section-head">
              <h2>정산</h2>
              <p>출금은 지갑에 쌓인 금액을 한 번에 가져갑니다.</p>
            </div>
            <dl className="metrics">
              <div className="metric">
                <dt>예치한 금액</dt>
                <dd>
                  {formatEth(totalSponsoredAmount)}
                  <small>계약 총액의 합</small>
                </dd>
              </div>
              <div className="metric">
                <dt>승인된 금액</dt>
                <dd>
                  {formatEth(approvedAmount)}
                  <small>승인·정산이 끝난 단계의 합</small>
                </dd>
              </div>
              <div className="metric">
                <dt>남은 금액</dt>
                <dd>
                  {formatEth(remainingAmount)}
                  <small>예치 − 승인</small>
                </dd>
              </div>
            </dl>
          </section>
        ) : null}
      </div>
    </div>
  );
}

/**
 * 실선 배지는 온체인에서 확정된 상태, 점선 배지는 아직 확정되지 않은 상태다.
 */
function stateBadgeClassName(state: string) {
  if (state === "completed") return "badge badge-ok";
  if (["refundable", "refunded", "failed"].includes(state)) {
    return "badge badge-risk";
  }
  if (["funded_unassigned", "assigned", "active"].includes(state)) {
    return "badge badge-chain";
  }
  return "badge badge-wait";
}

function toNumber(value: number | string) {
  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? numberValue : 0;
}

function formatEth(value: number | string) {
  return `${toNumber(value).toLocaleString("ko-KR", {
    maximumFractionDigits: 18,
  })} ETH`;
}
