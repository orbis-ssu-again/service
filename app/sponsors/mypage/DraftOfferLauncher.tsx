"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";

type SavedOfferDraft = {
  acceptanceDeadline?: string;
  developerListingId?: string;
  savedAt?: string;
  title?: string;
  totalAmountEth?: string;
};

const offerDraftStorageKey = "gidan:sponsor-private-agreement-draft";
const newAgreementOfferPath = "/sponsors/agreements/private/new";

export function DraftOfferLauncher() {
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const [draft, setDraft] = useState<SavedOfferDraft | null>(null);
  const launchButtonRef = useRef<HTMLButtonElement>(null);
  const modalRef = useRef<HTMLDivElement>(null);

  const draftTitle = useMemo(() => {
    if (!draft) return "아직 제목을 적지 않았습니다";
    return draft.title?.trim() || "아직 제목을 적지 않았습니다";
  }, [draft]);

  useEffect(() => {
    if (!isOpen) return;
    const modal = modalRef.current;
    const launchButton = launchButtonRef.current;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    modal?.querySelector<HTMLElement>("button, a, input")?.focus();
    function handleKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key === "Escape") {
        setIsOpen(false);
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
      (previouslyFocused ?? launchButton)?.focus();
    };
  }, [isOpen]);

  function openNewOfferFlow() {
    const savedDraft = window.localStorage.getItem(offerDraftStorageKey);
    if (!savedDraft) {
      router.push(newAgreementOfferPath);
      return;
    }

    try {
      setDraft(JSON.parse(savedDraft) as SavedOfferDraft);
      setIsOpen(true);
    } catch {
      window.localStorage.removeItem(offerDraftStorageKey);
      router.push(newAgreementOfferPath);
    }
  }

  function editDraft() {
    setIsOpen(false);
    router.push(newAgreementOfferPath);
  }

  function deleteDraft() {
    window.localStorage.removeItem(offerDraftStorageKey);
    setDraft(null);
    setIsOpen(false);
  }

  function startFreshOffer() {
    window.localStorage.removeItem(offerDraftStorageKey);
    setIsOpen(false);
    router.push(newAgreementOfferPath);
  }

  return (
    <>
      <button
        className="button"
        onClick={openNewOfferFlow}
        ref={launchButtonRef}
        type="button"
      >
        새 계약
      </button>

      {isOpen ? (
        <div
          className="modal-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setIsOpen(false);
          }}
        >
          <div
            aria-labelledby="saved-draft-title"
            aria-modal="true"
            className="modal"
            ref={modalRef}
            role="dialog"
          >
            <button
              aria-label="닫기"
              className="modal-close"
              onClick={() => setIsOpen(false)}
              type="button"
            >
              ×
            </button>
            <p className="eyebrow">임시저장</p>
            <h2 id="saved-draft-title">이어서 쓸 초안이 있습니다</h2>
            <p className="field-hint">
              이 브라우저에 저장해 둔 직접 제안 초안입니다.
            </p>

            <div className="stack">
              <dl className="desc-list">
                <div>
                  <dt>제목</dt>
                  <dd>{draftTitle}</dd>
                </div>
                <div>
                  <dt>받는 개발자</dt>
                  <dd>
                    {draft?.developerListingId
                      ? "골라 뒀습니다"
                      : "아직 없습니다"}
                  </dd>
                </div>
                <div>
                  <dt>수락 마감</dt>
                  <dd>{draft?.acceptanceDeadline || "아직 없습니다"}</dd>
                </div>
                <div>
                  <dt>전체 후원금</dt>
                  <dd>
                    {draft?.totalAmountEth
                      ? `${draft.totalAmountEth} ETH`
                      : "아직 없습니다"}
                  </dd>
                </div>
              </dl>

              <div className="button-row">
                <button className="button" onClick={editDraft} type="button">
                  저장한 내용으로 이어 쓰기
                </button>
                <button
                  className="button button-secondary"
                  onClick={startFreshOffer}
                  type="button"
                >
                  초안 버리고 새로 쓰기
                </button>
                <button className="link" onClick={deleteDraft} type="button">
                  초안만 지우고 닫기
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
