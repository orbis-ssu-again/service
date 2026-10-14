import Link from "next/link";

type OnboardingStep = {
  /**
   * Set to false for a step that only waits on someone else -- admin
   * verification, for one -- so it shows "기다리는 중" instead of a link to a
   * screen that cannot move anything forward.
   *
   * Undefined means "not declared", not "waiting". A caller that says nothing
   * keeps the link, because "기다리는 중" is a claim about another party and
   * printing it on a step the reader must do themselves (connecting a wallet,
   * say) is both false and a dead end.
   */
  actionable?: boolean;
  complete: boolean;
  href: string;
  label: string;
  note: string;
};

export function OnboardingChecklist({
  currentHref,
  eyebrow,
  steps,
  title,
}: {
  /**
   * Path of the screen this checklist is rendered on. A step pointing back here
   * is not a next action -- the reader is already looking at it.
   */
  currentHref?: string;
  eyebrow: string;
  steps: OnboardingStep[];
  title: string;
}) {
  const completed = steps.filter((step) => step.complete).length;
  const remaining = steps.length - completed;
  // Only the first unfinished step is the one to do now; the rest are still
  // waiting on it, and marking them all would give the reader four "next"s.
  const currentIndex = steps.findIndex((step) => !step.complete);

  return (
    <aside className="stack">
      <div>
        <p className="eyebrow">{eyebrow}</p>
        <h2 className="panel-title">{title}</h2>
        <p className="field-hint">
          {remaining === 0
            ? "준비가 끝났습니다."
            : `${steps.length}단계 중 ${remaining}단계가 남았습니다.`}
        </p>
      </div>
      <ol className="steps">
        {steps.map((step, index) => {
          const isCurrent = index === currentIndex;
          // Three outcomes, in order: a step declared non-actionable is waiting
          // on someone else; a step whose href is this very screen has nowhere
          // to send the reader, so it shows nothing (the "now" highlight already
          // points at it); everything else keeps its link.
          const waitsOnSomeoneElse = step.actionable === false;
          const opensElsewhere =
            !waitsOnSomeoneElse && step.href !== currentHref;

          return (
            <li
              className="step"
              data-state={
                step.complete ? "done" : isCurrent ? "now" : undefined
              }
              key={step.label}
            >
              <span className="step-no">{step.complete ? "✓" : index + 1}</span>
              <div>
                <span className="step-title">{step.label}</span>
                <p className="step-meta">{step.note}</p>
                {isCurrent && opensElsewhere ? (
                  <Link className="link" href={step.href}>
                    이 단계 열기
                  </Link>
                ) : null}
                {isCurrent && waitsOnSomeoneElse ? (
                  <span className="badge badge-wait">기다리는 중</span>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
    </aside>
  );
}
