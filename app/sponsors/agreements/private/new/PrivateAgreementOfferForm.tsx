"use client";

import { formatUnits, parseUnits } from "viem";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  GIWA_SEPOLIA_CHAIN_ID,
  GIWA_SEPOLIA_NETWORK_NAME,
} from "@/packages/blockchain/config";

type DeveloperListingOption = {
  id: string;
  displayName: string;
  headline: string;
  walletAddress: string;
};

type MilestoneDraft = {
  acceptanceCriteria: string;
  amountEth: string;
  description: string;
  dueAt: string;
  gracePeriodDays: number;
  reviewPeriodDays: number;
  title: string;
};

type AgreementOfferDraft = {
  acceptanceDeadline: string;
  developerListingId: string;
  giwaFeatureRequirements: string;
  licenseSpdxId: string;
  milestones: MilestoneDraft[];
  repositoryUrl: string;
  savedAt?: string;
  selectionDeadline: string;
  sponsorMessage: string;
  summary: string;
  title: string;
  totalAmountEth: string;
};

type PendingAgreementCreation = {
  agreementId: string;
  requestJson: string;
};

type PrivateAgreementOfferFormProps = {
  developers: DeveloperListingOption[];
  initialDeveloperListingId?: string;
};

const draftStorageKey = "gidan:sponsor-private-agreement-draft";

const steps = [
  {
    label: "작업 내용",
    meta: "누구에게 무엇을 맡길지 적습니다.",
    num: 1,
  },
  {
    label: "예산과 마감",
    meta: "전체 후원금과 두 개의 마감을 정합니다.",
    num: 2,
  },
  {
    label: "단계와 금액",
    meta: "단계마다 금액과 완료 조건을 정합니다.",
    num: 3,
  },
  {
    label: "확인과 예치",
    meta: "내용을 확인하고 보내면 계약 화면에서 예치합니다.",
    num: 4,
  },
] as const;

const emptyMilestone = (): MilestoneDraft => ({
  acceptanceCriteria: "",
  amountEth: "",
  description: "",
  dueAt: "",
  gracePeriodDays: 7,
  reviewPeriodDays: 7,
  title: "",
});

function initialDraft(developerListingId: string): AgreementOfferDraft {
  return {
    acceptanceDeadline: "",
    developerListingId,
    giwaFeatureRequirements: "Dojang, Flashblocks, Explorer",
    licenseSpdxId: "MIT",
    milestones: [emptyMilestone()],
    repositoryUrl: "",
    selectionDeadline: "",
    sponsorMessage: "",
    summary: "",
    title: "",
    totalAmountEth: "",
  };
}

export function PrivateAgreementOfferForm({
  developers,
  initialDeveloperListingId,
}: PrivateAgreementOfferFormProps) {
  const selectedDeveloperListingId =
    initialDeveloperListingId &&
    developers.some((developer) => developer.id === initialDeveloperListingId)
      ? initialDeveloperListingId
      : "";
  const initialDeveloper = developers.find(
    (developer) => developer.id === selectedDeveloperListingId,
  );
  const [draft, setDraft] = useState<AgreementOfferDraft>(
    initialDraft(selectedDeveloperListingId),
  );
  const [currentStep, setCurrentStep] = useState(1);
  const [developerSearch, setDeveloperSearch] = useState(
    initialDeveloper
      ? `${initialDeveloper.displayName} · ${initialDeveloper.headline}`
      : "",
  );
  const [attachmentFile, setAttachmentFile] = useState<File | null>(null);
  const [agreeTerms, setAgreeTerms] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [pendingCreation, setPendingCreation] =
    useState<PendingAgreementCreation | null>(null);
  const previewButtonRef = useRef<HTMLButtonElement>(null);
  const previewModalRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const restoreDraft = window.setTimeout(() => {
      const savedDraft = window.localStorage.getItem(draftStorageKey);
      if (!savedDraft) return;

      try {
        const parsed = JSON.parse(savedDraft) as AgreementOfferDraft;
        setDraft({
          ...parsed,
          developerListingId:
            selectedDeveloperListingId || parsed.developerListingId || "",
        });
        const restoredDeveloper = developers.find(
          (developer) =>
            developer.id ===
            (selectedDeveloperListingId || parsed.developerListingId),
        );
        setDeveloperSearch(
          restoredDeveloper
            ? `${restoredDeveloper.displayName} · ${restoredDeveloper.headline}`
            : "",
        );
        setMessage("이 브라우저에 저장해 둔 초안을 불러왔습니다.");
      } catch {
        window.localStorage.removeItem(draftStorageKey);
      }
    }, 0);

    return () => window.clearTimeout(restoreDraft);
  }, [developers, selectedDeveloperListingId]);

  useEffect(() => {
    if (!isModalOpen) return;
    const modal = previewModalRef.current;
    const previewButton = previewButtonRef.current;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    modal?.querySelector<HTMLElement>("button, a, input")?.focus();
    function handleKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        setIsModalOpen(false);
        return;
      }
      if (event.key !== "Tab" || !modal) return;
      const focusable = Array.from(
        modal.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], input:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
      const first = focusable[0];
      const last = focusable.at(-1);
      if (!first || !last) return;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      (previouslyFocused ?? previewButton)?.focus();
    };
  }, [isModalOpen]);

  const selectedDeveloper = developers.find(
    (developer) => developer.id === draft.developerListingId,
  );
  const developerSearchText = developerSearch.trim().toLowerCase();
  const searchedDevelopers = developerSearchText
    ? developers.filter((developer) =>
        [
          developer.displayName,
          developer.headline,
          developer.walletAddress,
          shortAddress(developer.walletAddress),
        ]
          .join(" ")
          .toLowerCase()
          .includes(developerSearchText),
      )
    : developers;
  const filteredDevelopers =
    selectedDeveloper &&
    !searchedDevelopers.some((developer) => developer.id === selectedDeveloper.id)
      ? [selectedDeveloper, ...searchedDevelopers]
      : searchedDevelopers;
  const totalAmount = toAmount(draft.totalAmountEth);
  const milestoneSum = useMemo(
    () =>
      draft.milestones.reduce(
        (sum, milestone) => sum + toAmount(milestone.amountEth),
        0n,
      ),
    [draft.milestones],
  );
  const amountMatches = totalAmount > 0n && totalAmount === milestoneSum;
  const validationErrors = useMemo(
    () => getValidationErrors(draft, amountMatches),
    [amountMatches, draft],
  );
  const isFormComplete = validationErrors.length === 0;
  const isStep1Complete = Boolean(
    draft.developerListingId &&
      draft.repositoryUrl.trim() &&
      draft.title.trim() &&
      draft.summary.trim(),
  );
  const isStep2Complete = Boolean(
    draft.licenseSpdxId.trim() &&
      draft.giwaFeatureRequirements.trim() &&
      toAmount(draft.totalAmountEth) > 0n &&
      draft.selectionDeadline &&
      draft.acceptanceDeadline,
  );
  const isStep3Complete =
    draft.milestones.length > 0 &&
    draft.milestones.every(
      (milestone) =>
        milestone.title.trim() &&
        toAmount(milestone.amountEth) > 0n &&
        milestone.dueAt &&
        milestone.acceptanceCriteria.trim(),
    ) &&
    amountMatches;
  const isStep4Complete =
    isStep1Complete && isStep2Complete && isStep3Complete && agreeTerms;

  function updateDraft<K extends keyof AgreementOfferDraft>(
    key: K,
    value: AgreementOfferDraft[K],
  ) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  function updateMilestone<K extends keyof MilestoneDraft>(
    index: number,
    key: K,
    value: MilestoneDraft[K],
  ) {
    setDraft((current) => ({
      ...current,
      milestones: current.milestones.map((milestone, milestoneIndex) =>
        milestoneIndex === index ? { ...milestone, [key]: value } : milestone,
      ),
    }));
  }

  function addMilestone() {
    setDraft((current) => {
      if (current.milestones.length >= 5) return current;
      return { ...current, milestones: [...current.milestones, emptyMilestone()] };
    });
  }

  function removeMilestone(index: number) {
    setDraft((current) => ({
      ...current,
      milestones:
        current.milestones.length === 1
          ? current.milestones
          : current.milestones.filter((_, milestoneIndex) => milestoneIndex !== index),
    }));
  }

  function saveDraft() {
    // 후원사 마이페이지의 임시저장 진입점과 같은 브라우저 저장소를 사용합니다.
    window.localStorage.setItem(
      draftStorageKey,
      JSON.stringify({ ...draft, savedAt: new Date().toISOString() }),
    );
    setMessage("현재 입력 내용을 이 브라우저에 임시저장했습니다.");
  }

  async function submitAgreement(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isFormComplete || !agreeTerms) {
      setMessage("필수 항목과 동의를 확인한 뒤에 보낼 수 있습니다.");
      return;
    }

    setBusy(true);
    setMessage("");
    try {
      const attachments = attachmentFile
        ? [await attachmentManifestForFile(attachmentFile)]
        : [];
      const requestJson = JSON.stringify({
        acceptanceDeadline: asIsoDate(draft.acceptanceDeadline),
        attachments,
        developerListingId: draft.developerListingId,
        giwaFeatureRequirements: draft.giwaFeatureRequirements
          .split(",")
          .map((value) => value.trim())
          .filter(Boolean),
        licenseSpdxId: draft.licenseSpdxId,
        milestones: draft.milestones.map((milestone) => ({
          acceptanceCriteria: milestone.acceptanceCriteria,
          amountEth: milestone.amountEth,
          description: milestone.description,
          dueAt: asIsoDate(milestone.dueAt),
          gracePeriodDays: milestone.gracePeriodDays,
          reviewPeriodDays: milestone.reviewPeriodDays,
          title: milestone.title,
        })),
        repositoryUrl: draft.repositoryUrl,
        selectionDeadline: asIsoDate(draft.selectionDeadline),
        sourceType: "direct_offer",
        summary: withSponsorMessage(draft.summary, draft.sponsorMessage),
        title: draft.title,
      });
      if (pendingCreation && pendingCreation.requestJson !== requestJson) {
        throw new Error(
          "이미 만든 계약 초안과 입력 내용이 달라졌습니다. 계약 화면에서 첨부를 마쳤는지 확인하거나 새 초안을 시작해 주세요.",
        );
      }
      let agreementId = pendingCreation?.agreementId ?? null;
      if (!agreementId) {
        const response = await fetch("/api/agreements", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: requestJson,
        });
        const payload = (await response.json()) as {
          agreementId?: string;
          error?: string;
        };
        if (!response.ok || !payload.agreementId) {
          throw new Error(
            payload.error ??
              "계약 제안을 만들지 못했습니다. 입력 내용을 확인해 주세요.",
          );
        }
        agreementId = payload.agreementId;
        setPendingCreation({ agreementId, requestJson });
      }

      if (attachmentFile) {
        await uploadAttachment(agreementId, attachmentFile);
      }
      window.localStorage.removeItem(draftStorageKey);
      window.location.assign(`/agreements/${agreementId}`);
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : "계약 제안을 만들지 못했습니다. 입력 내용을 확인해 주세요.",
      );
      setBusy(false);
    }
  }

  return (
    <>
      <form className="stack-lg" onSubmit={submitAgreement}>
        <ol className="steps" aria-label="직접 제안 작성 단계">
          {steps.map((step) => {
            const indicator = getStepIndicator(step.num, [
              isStep1Complete,
              isStep2Complete,
              isStep3Complete,
              isStep4Complete,
            ], currentStep);
            const isActive = currentStep === step.num;

            return (
              <li
                className="step"
                data-state={
                  indicator.status === "complete"
                    ? "done"
                    : isActive
                      ? "now"
                      : undefined
                }
                key={step.num}
              >
                <span className="step-no">{step.num}</span>
                <div>
                  <span className="step-title">{step.label}</span>
                  <p className="step-meta">{step.meta}</p>
                </div>
                <span className={stepBadgeClassName(indicator.status)}>
                  {indicator.title}
                </span>
              </li>
            );
          })}
        </ol>

        {message ? (
          <p
            className={
              message.includes("확인")
                ? "notice notice-risk"
                : "notice notice-plain"
            }
            role="status"
          >
            {message}
          </p>
        ) : null}

        {currentStep === 1 ? (
          <section className="panel form">
            <div className="panel-head">
              <h2>작업 내용</h2>
              <p className="field-hint">고른 개발자에게만 이 계약이 갑니다.</p>
            </div>

            <div className="field">
              <label htmlFor="offer-developer-search">받는 개발자 찾기</label>
              <input
                id="offer-developer-search"
                onChange={(event) => setDeveloperSearch(event.target.value)}
                placeholder="이름, 소개, 지갑 주소로 찾습니다"
                value={developerSearch}
              />
              <p className="field-hint">
                아래 후보에서 한 명을 누르면 선택됩니다.
              </p>
            </div>

            <div
              aria-label="개발자 후보"
              className="filters"
              role="listbox"
            >
              {filteredDevelopers.map((developer) => {
                const isSelected = developer.id === draft.developerListingId;

                return (
                  <button
                    aria-selected={isSelected}
                    className="chip"
                    data-selected={isSelected}
                    key={developer.id}
                    onClick={() => {
                      updateDraft("developerListingId", developer.id);
                      setDeveloperSearch(
                        `${developer.displayName} · ${developer.headline}`,
                      );
                    }}
                    role="option"
                    type="button"
                  >
                    {developer.displayName}
                  </button>
                );
              })}
            </div>

            {filteredDevelopers.length === 0 ? (
              <p className="field-hint">
                찾는 개발자가 없습니다. 검색어를 지우고 다시 찾아 보세요.
              </p>
            ) : null}

            {selectedDeveloperListingId ? (
              <p className="field-hint">
                개발자 목록에서 누른 개발자를 미리 골라 두었습니다.
              </p>
            ) : null}

            {selectedDeveloper ? (
              <dl className="facts">
                <div>
                  <dt>받는 개발자</dt>
                  <dd>{selectedDeveloper.displayName}</dd>
                </div>
                <div>
                  <dt>소개</dt>
                  <dd>{selectedDeveloper.headline}</dd>
                </div>
                <div>
                  <dt>받을 지갑</dt>
                  <dd>
                    <span className="addr">
                      <code>{selectedDeveloper.walletAddress}</code>
                    </span>
                  </dd>
                </div>
              </dl>
            ) : null}

            <label className="field">
              <span>공개 GitHub 저장소</span>
              <input
                name="repositoryUrl"
                onChange={(event) =>
                  updateDraft("repositoryUrl", event.target.value)
                }
                placeholder="https://github.com/org/repository"
                required
                type="url"
                value={draft.repositoryUrl}
              />
            </label>

            <label className="field">
              <span>제목</span>
              <input
                name="title"
                onChange={(event) => updateDraft("title", event.target.value)}
                placeholder="맡기려는 일을 한 줄로 적습니다"
                required
                value={draft.title}
              />
            </label>

            <label className="field">
              <span>풀어야 할 문제와 기대하는 결과</span>
              <textarea
                name="summary"
                onChange={(event) => updateDraft("summary", event.target.value)}
                placeholder="지금 무엇이 문제인지, 무엇이 나와야 끝난 것인지 적어 주세요."
                required
                value={draft.summary}
              />
            </label>

            <div className="field">
              <label htmlFor="offer-attachment">참고 자료 (선택)</label>
              <input
                accept=".pdf,.jpg,.jpeg,.png,.txt,application/pdf,image/jpeg,image/png,text/plain"
                id="offer-attachment"
                name="attachment"
                onChange={(event) =>
                  setAttachmentFile(event.target.files?.[0] ?? null)
                }
                type="file"
              />
              <p className="field-hint">
                {attachmentFile
                  ? `붙인 파일 · ${attachmentFile.name}`
                  : "PDF, 이미지, 텍스트 파일 하나를 붙일 수 있습니다."}
              </p>
            </div>

            <label className="field">
              <span>개발자에게 전할 말 (선택)</span>
              <textarea
                name="sponsorMessage"
                onChange={(event) =>
                  updateDraft("sponsorMessage", event.target.value)
                }
                placeholder="제안을 보내는 이유나 배경을 짧게 적어 주세요."
                value={draft.sponsorMessage}
              />
            </label>

            <div className="button-row">
              <button
                className="button"
                onClick={() => setCurrentStep(2)}
                type="button"
              >
                예산과 마감
              </button>
            </div>
          </section>
        ) : null}

        {currentStep === 2 ? (
          <section className="panel form">
            <div className="panel-head">
              <h2>예산과 마감</h2>
              <p className="field-hint">
                여기서 정한 금액이 나중에 한 번에 예치할 금액입니다.
              </p>
            </div>

            <div className="field">
              <label htmlFor="offer-total-amount">
                전체 후원금 (테스트 ETH)
              </label>
              <input
                id="offer-total-amount"
                inputMode="decimal"
                min="0"
                name="totalAmountEth"
                onChange={(event) =>
                  handleAmountInput(event.target.value, (value) =>
                    updateDraft("totalAmountEth", value),
                  )
                }
                onKeyDown={preventInvalidAmountKey}
                placeholder="0.01"
                required
                step="any"
                type="number"
                value={draft.totalAmountEth}
              />
              <p className="field-hint">
                {draft.totalAmountEth
                  ? `적은 금액 · ${draft.totalAmountEth} ETH`
                  : "단계 금액을 모두 더한 값과 같아야 합니다."}
              </p>
            </div>

            <div className="field">
              <label htmlFor="offer-selection-deadline">선정 마감</label>
              <input
                id="offer-selection-deadline"
                name="selectionDeadline"
                onChange={(event) =>
                  updateDraft("selectionDeadline", event.target.value)
                }
                required
                type="datetime-local"
                value={draft.selectionDeadline}
              />
              <p className="field-hint">
                이 날짜까지 선정하지 않으면, 마감이 지난 뒤 직접 환불을 신청할
                수 있습니다.
              </p>
            </div>

            <div className="field">
              <label htmlFor="offer-acceptance-deadline">개발자 수락 마감</label>
              <input
                id="offer-acceptance-deadline"
                name="acceptanceDeadline"
                onChange={(event) =>
                  updateDraft("acceptanceDeadline", event.target.value)
                }
                required
                type="datetime-local"
                value={draft.acceptanceDeadline}
              />
              <p className="field-hint">
                이 시각까지 개발자가 답하지 않으면 제안이 만료됩니다.
              </p>
            </div>

            <p className="field-hint">
              선정 마감은 90일, 전체 기간은 365일, 검토 기간과 유예 기간은 각각
              30일을 넘을 수 없습니다.
            </p>

            <div className="field">
              <label htmlFor="offer-license">SPDX 라이선스</label>
              <select
                id="offer-license"
                name="licenseSpdxId"
                onChange={(event) =>
                  updateDraft("licenseSpdxId", event.target.value)
                }
                required
                value={draft.licenseSpdxId}
              >
                <option value="MIT">MIT</option>
                <option value="Apache-2.0">Apache-2.0</option>
                <option value="BSD-3-Clause">BSD-3-Clause</option>
                <option value="GPL-3.0">GPL-3.0</option>
                <option value="AGPL-3.0">AGPL-3.0</option>
              </select>
              <p className="field-hint">
                개발자가 낸 결과물을 어떤 조건으로 공개할지 정합니다.
              </p>
            </div>

            <div className="field">
              <label htmlFor="offer-giwa-features">쓸 GIWA 기능</label>
              <input
                id="offer-giwa-features"
                name="giwaFeatureRequirements"
                onChange={(event) =>
                  updateDraft("giwaFeatureRequirements", event.target.value)
                }
                placeholder="Dojang, Flashblocks, Explorer"
                required
                value={draft.giwaFeatureRequirements}
              />
              <p className="field-hint">쉼표로 구분해 적습니다.</p>
            </div>

            <div className="button-row">
              <button
                className="button button-secondary"
                onClick={() => setCurrentStep(1)}
                type="button"
              >
                작업 내용 고치기
              </button>
              <button
                className="button"
                onClick={() => setCurrentStep(3)}
                type="button"
              >
                단계와 금액
              </button>
            </div>
          </section>
        ) : null}

        {currentStep === 3 ? (
          <section className="panel form">
            <div className="panel-head">
              <h2>단계와 금액</h2>
              <p className="field-hint">
                단계는 최대 5개까지 만들 수 있습니다.
              </p>
            </div>

            {draft.milestones.map((milestone, index) => (
              <fieldset className="field-group" key={index}>
                <legend>단계 {index + 1}</legend>

                <div className="form">
                  <label className="field">
                    <span>제목</span>
                    <input
                      onChange={(event) =>
                        updateMilestone(index, "title", event.target.value)
                      }
                      placeholder="이 단계의 목표를 한 줄로 적습니다"
                      required
                      value={milestone.title}
                    />
                  </label>

                  <label className="field">
                    <span>이 단계에 걸린 금액 (테스트 ETH)</span>
                    <input
                      inputMode="decimal"
                      min="0"
                      onChange={(event) =>
                        handleAmountInput(event.target.value, (value) =>
                          updateMilestone(index, "amountEth", value),
                        )
                      }
                      onKeyDown={preventInvalidAmountKey}
                      placeholder="0.01"
                      required
                      step="any"
                      type="number"
                      value={milestone.amountEth}
                    />
                  </label>

                  <label className="field">
                    <span>설명 (선택)</span>
                    <textarea
                      onChange={(event) =>
                        updateMilestone(index, "description", event.target.value)
                      }
                      placeholder="이 단계에서 할 일의 범위를 적어 주세요."
                      value={milestone.description}
                    />
                  </label>

                  <label className="field">
                    <span>완료 조건</span>
                    <textarea
                      onChange={(event) =>
                        updateMilestone(
                          index,
                          "acceptanceCriteria",
                          event.target.value,
                        )
                      }
                      placeholder="무엇을 제출하면 이 단계 금액을 승인할지 적어 주세요."
                      required
                      value={milestone.acceptanceCriteria}
                    />
                  </label>

                  <div className="field-row">
                    <label className="field">
                      <span>완료 기한</span>
                      <input
                        onChange={(event) =>
                          updateMilestone(index, "dueAt", event.target.value)
                        }
                        required
                        type="datetime-local"
                        value={milestone.dueAt}
                      />
                    </label>
                    <label className="field">
                      <span>후원사 검토 기간 (일)</span>
                      <input
                        max={30}
                        min={1}
                        onChange={(event) =>
                          updateMilestone(
                            index,
                            "reviewPeriodDays",
                            Number(event.target.value),
                          )
                        }
                        required
                        type="number"
                        value={milestone.reviewPeriodDays}
                      />
                    </label>
                    <label className="field">
                      <span>기한 초과 유예 (일)</span>
                      <input
                        max={30}
                        min={0}
                        onChange={(event) =>
                          updateMilestone(
                            index,
                            "gracePeriodDays",
                            Number(event.target.value),
                          )
                        }
                        required
                        type="number"
                        value={milestone.gracePeriodDays}
                      />
                    </label>
                  </div>

                  {draft.milestones.length > 1 ? (
                    <button
                      className="link"
                      onClick={() => removeMilestone(index)}
                      type="button"
                    >
                      이 단계 지우기
                    </button>
                  ) : null}
                </div>
              </fieldset>
            ))}

            {draft.milestones.length < 5 ? (
              <button
                className="button button-secondary"
                onClick={addMilestone}
                type="button"
              >
                단계 추가
              </button>
            ) : (
              <p className="field-hint">
                단계는 최대 5개까지 만들 수 있습니다.
              </p>
            )}

            <ValidationMessage
              amountMatches={amountMatches}
              milestoneSum={milestoneSum}
              totalAmount={totalAmount}
            />

            <div className="button-row">
              <button
                className="button button-secondary"
                onClick={() => setCurrentStep(2)}
                type="button"
              >
                예산과 마감 고치기
              </button>
              <button
                className="button"
                onClick={() => setCurrentStep(4)}
                type="button"
              >
                확인과 예치
              </button>
            </div>
          </section>
        ) : null}

        {currentStep === 4 ? (
          <section className="panel form">
            <div className="panel-head">
              <h2>예치 전 확인</h2>
              <p className="field-hint">
                보내기 전에 고정되는 값을 모두 펼쳐 두었습니다.
              </p>
            </div>

            {isFormComplete ? (
              <>
                <dl className="facts">
                  <div>
                    <dt>네트워크</dt>
                    <dd>
                      {GIWA_SEPOLIA_NETWORK_NAME} · 체인 번호{" "}
                      {GIWA_SEPOLIA_CHAIN_ID}
                    </dd>
                  </div>
                  <div>
                    <dt>받는 사람</dt>
                    <dd>{selectedDeveloper?.displayName ?? "아직 없습니다"}</dd>
                  </div>
                  <div>
                    <dt>받을 지갑</dt>
                    <dd>
                      <span className="addr">
                        <code>
                          {selectedDeveloper?.walletAddress ?? "아직 없습니다"}
                        </code>
                      </span>
                    </dd>
                  </div>
                  <div>
                    <dt>금액</dt>
                    <dd>{formatEth(totalAmount)}</dd>
                  </div>
                  <div>
                    <dt>단계</dt>
                    <dd>{draft.milestones.length}단계</dd>
                  </div>
                  <div>
                    <dt>지금 움직이는 돈</dt>
                    <dd>없음 · 제안만 보냅니다</dd>
                  </div>
                  <div>
                    <dt>기대하는 기록</dt>
                    <dd>아직 없습니다 · 예치할 때 체인에 남습니다</dd>
                  </div>
                </dl>

                <p className="notice notice-risk">
                  예치한 금액은 개발자가 수락하면 계약 취소로는 돌려받을 수
                  없습니다. 이후에는 단계별 승인·분쟁 결과에 따라서만
                  정산됩니다.
                </p>

                <label className="checkbox-field">
                  <input
                    checked={agreeTerms}
                    onChange={(event) => setAgreeTerms(event.target.checked)}
                    type="checkbox"
                  />
                  <span>
                    적은 내용이 정확함을 확인했습니다. 제안을 보내면 계약
                    화면에서 예치와 단계별 검토가 이어집니다.
                  </span>
                </label>
              </>
            ) : (
              <div className="notice notice-risk">
                <strong>아직 채우지 않은 항목이 있습니다</strong>
                <ul className="bullets">
                  {validationErrors.map((error) => (
                    <li key={error}>{error}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="button-row">
              <button
                className="button button-secondary"
                onClick={() => setCurrentStep(3)}
                type="button"
              >
                단계와 금액 고치기
              </button>
              <button
                className="button button-secondary"
                disabled={!isFormComplete}
                onClick={() => setIsModalOpen(true)}
                ref={previewButtonRef}
                type="button"
              >
                계약 전문 미리보기
              </button>
              <button className="link" onClick={saveDraft} type="button">
                이 브라우저에 임시저장
              </button>
              <button
                className="button"
                disabled={!isFormComplete || !agreeTerms || busy}
                type="submit"
              >
                {busy
                  ? "보내는 중…"
                  : pendingCreation
                    ? "첨부 파일 다시 올리기"
                    : "제안 보내기"}
              </button>
            </div>
          </section>
        ) : null}
      </form>

      {isModalOpen ? (
        <div
          className="modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setIsModalOpen(false);
            }
          }}
        >
          <div
            aria-labelledby="agreement-preview-title"
            aria-modal="true"
            className="modal"
            ref={previewModalRef}
            role="dialog"
          >
            <button
              aria-label="미리보기 닫기"
              className="modal-close"
              onClick={() => setIsModalOpen(false)}
              type="button"
            >
              ×
            </button>
            <p className="eyebrow">보내기 전 확인</p>
            <h2 id="agreement-preview-title">{draft.title}</h2>
            <p className="field-hint">개발자가 받게 될 내용 그대로입니다.</p>

            <div className="stack">
              <dl className="desc-list">
                <div>
                  <dt>받는 사람</dt>
                  <dd>
                    {selectedDeveloper
                      ? `${selectedDeveloper.displayName} · ${selectedDeveloper.headline}`
                      : "아직 없습니다"}
                  </dd>
                </div>
                <div>
                  <dt>받을 지갑</dt>
                  <dd>
                    <span className="addr">
                      <code>
                        {selectedDeveloper?.walletAddress ?? "아직 없습니다"}
                      </code>
                    </span>
                  </dd>
                </div>
                <div>
                  <dt>전체 후원금</dt>
                  <dd>{formatEth(totalAmount)}</dd>
                </div>
                <div>
                  <dt>공개 저장소</dt>
                  <dd>{draft.repositoryUrl}</dd>
                </div>
                <div>
                  <dt>라이선스</dt>
                  <dd>{draft.licenseSpdxId}</dd>
                </div>
                <div>
                  <dt>쓸 GIWA 기능</dt>
                  <dd>{draft.giwaFeatureRequirements}</dd>
                </div>
                <div>
                  <dt>선정 마감</dt>
                  <dd>{formatDeadline(draft.selectionDeadline)}</dd>
                </div>
                <div>
                  <dt>개발자 수락 마감</dt>
                  <dd>{formatDeadline(draft.acceptanceDeadline)}</dd>
                </div>
                <div>
                  <dt>참고 자료</dt>
                  <dd>{attachmentFile ? attachmentFile.name : "아직 없습니다"}</dd>
                </div>
                <div>
                  <dt>작업 내용</dt>
                  <dd className="preserve-lines">{draft.summary}</dd>
                </div>
                {draft.sponsorMessage.trim() ? (
                  <div>
                    <dt>전할 말</dt>
                    <dd className="preserve-lines">{draft.sponsorMessage}</dd>
                  </div>
                ) : null}
              </dl>

              <p className="field-hint">
                {draft.milestones.length}단계 · 합계 {formatEth(milestoneSum)}
              </p>

              <div className="milestones">
                {draft.milestones.map((milestone, index) => (
                  <div
                    className="milestone"
                    key={`${index}-${milestone.title}`}
                  >
                    <span className="milestone-no">{index + 1}</span>
                    <div>
                      <span className="milestone-title">{milestone.title}</span>
                      <p className="milestone-meta">
                        {milestone.acceptanceCriteria}
                      </p>
                    </div>
                    <span className="milestone-amount">
                      {formatEth(toAmount(milestone.amountEth))}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

function ValidationMessage({
  amountMatches,
  milestoneSum,
  totalAmount,
}: {
  amountMatches: boolean;
  milestoneSum: bigint;
  totalAmount: bigint;
}) {
  if (amountMatches) {
    return (
      <p className="notice notice-ok">
        단계 금액의 합이 전체 후원금과 같습니다 · {formatEth(totalAmount)}
      </p>
    );
  }

  return (
    <p className="notice notice-risk" role="alert">
      <strong>두 금액이 아직 다릅니다</strong>전체 후원금{" "}
      {formatEth(totalAmount)} · 단계 금액의 합 {formatEth(milestoneSum)}
    </p>
  );
}

function getValidationErrors(draft: AgreementOfferDraft, amountMatches: boolean) {
  const errors: string[] = [];
  if (!draft.developerListingId) {
    errors.push("1단계 · 계약할 개발자를 골라 주세요.");
  }
  if (!draft.title.trim()) {
    errors.push("1단계 · 제목을 적어 주세요.");
  }
  if (!draft.summary.trim()) {
    errors.push("1단계 · 풀어야 할 문제와 기대하는 결과를 적어 주세요.");
  }
  if (!draft.repositoryUrl.trim()) {
    errors.push("1단계 · 공개 GitHub 저장소를 적어 주세요.");
  }
  if (!draft.licenseSpdxId.trim()) {
    errors.push("2단계 · SPDX 라이선스를 골라 주세요.");
  }
  if (!draft.giwaFeatureRequirements.trim()) {
    errors.push("2단계 · 쓸 GIWA 기능을 적어 주세요.");
  }
  if (!draft.totalAmountEth.trim() || toAmount(draft.totalAmountEth) <= 0n) {
    errors.push("2단계 · 전체 후원금을 0보다 크게 적어 주세요.");
  }
  if (!draft.selectionDeadline || !draft.acceptanceDeadline) {
    errors.push("2단계 · 선정 마감과 개발자 수락 마감을 모두 정해 주세요.");
  }
  if (draft.milestones.length < 1) {
    errors.push("3단계 · 단계를 하나 이상 적어 주세요.");
  }
  draft.milestones.forEach((milestone, index) => {
    const label = `단계 ${index + 1}`;
    if (!milestone.title.trim()) {
      errors.push(`3단계 · ${label}의 제목을 적어 주세요.`);
    }
    if (!milestone.amountEth.trim() || toAmount(milestone.amountEth) <= 0n) {
      errors.push(`3단계 · ${label}의 금액을 0보다 크게 적어 주세요.`);
    }
    if (!milestone.dueAt) {
      errors.push(`3단계 · ${label}의 완료 기한을 정해 주세요.`);
    }
    if (!milestone.acceptanceCriteria.trim()) {
      errors.push(`3단계 · ${label}의 완료 조건을 적어 주세요.`);
    }
  });
  if (!amountMatches) {
    errors.push("3단계 · 전체 후원금과 단계 금액의 합이 같아야 합니다.");
  }
  return errors;
}

function getStepIndicator(
  step: number,
  completeByStep: boolean[],
  currentStep: number,
) {
  const isComplete = completeByStep[step - 1] ?? false;
  const isVisitedOrActive = currentStep >= step;

  if (isComplete) {
    return { icon: "✓", status: "complete", title: "작성 완료" };
  }
  if (isVisitedOrActive) {
    return { icon: "!", status: "needs-input", title: "작성 필요" };
  }
  return { icon: "·", status: "idle", title: "대기 중" };
}

/**
 * 실선 배지는 확정된 사실, 점선 배지는 아직 확정되지 않은 것이다. 작성 단계는
 * 온체인 사실이 아니므로 완료만 실선(`.badge-ok`)이고 나머지는 점선이다.
 */
function stepBadgeClassName(status: string) {
  if (status === "complete") return "badge badge-ok";
  if (status === "needs-input") return "badge badge-wait";
  return "badge badge-off";
}

function handleAmountInput(value: string, onChange: (value: string) => void) {
  if (value === "" || /^\d*\.?\d*$/.test(value)) {
    onChange(value);
  }
}

function preventInvalidAmountKey(event: KeyboardEvent<HTMLInputElement>) {
  if (["e", "E", "+", "-"].includes(event.key)) {
    event.preventDefault();
  }
}

function withSponsorMessage(summary: string, sponsorMessage: string) {
  const message = sponsorMessage.trim();
  if (!message) return summary;
  return `${summary.trim()}\n\nSponsor message:\n${message}`;
}

function asIsoDate(value: string) {
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return "";
  return parsed.toISOString();
}

/** 미리보기에서만 쓰는 표시용 서식. 저장되는 값은 `asIsoDate`가 만든다. */
function formatDeadline(value: string) {
  if (!value) return "아직 정하지 않음";
  const parsed = new Date(value);
  if (!Number.isFinite(parsed.getTime())) return value;
  return parsed.toLocaleString("ko-KR");
}

async function uploadAttachment(agreementId: string, file: File) {
  const form = new FormData();
  form.set("agreementId", agreementId);
  form.set("attachment", file);
  const response = await fetch("/api/agreements/private/attachments", {
    body: form,
    method: "POST",
  });
  const payload = (await response.json()) as { error?: string };
  if (!response.ok) {
    throw new Error(payload.error ?? "첨부파일을 업로드하지 못했습니다.");
  }
}

async function attachmentManifestForFile(file: File) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    await file.arrayBuffer(),
  );
  const contentSha256 = Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return {
    contentSha256,
    contentType: file.type,
    fileName: file.name.normalize("NFC").trim(),
    fileSize: file.size,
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

function shortAddress(address: string) {
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}
