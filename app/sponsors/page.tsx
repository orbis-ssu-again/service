import Link from "next/link";

export const metadata = {
  title: "후원사 안내",
  description:
    "단계와 완료 조건을 직접 정하고, 각 단계가 끝날 때마다 결과를 보고 지급합니다.",
};

export default function SponsorsPage() {
  return (
    <main>
      <section className="hero section-shell">
        <p className="eyebrow">기업·공공기관</p>
        <h1>
          필요한 작업을 맡기고,
          <br />
          사람을 함께 키웁니다
        </h1>
        <p>
          단계와 완료 조건을 직접 정하고, 각 단계가 끝날 때마다 결과를 보고
          지급합니다.
        </p>
        <div className="button-row">
          <Link className="button" href="/sponsors/profile">
            후원사로 시작
          </Link>
          <Link className="link" href="/sponsors/mypage">
            후원 현황
          </Link>
        </div>
      </section>

      <div className="page">
        <section className="section-shell">
          <div className="section-head">
            <h2>후원 절차 다섯 단계</h2>
          </div>
          <div className="flow-rail">
            <div className="flow-step">
              <span>01</span>
              <strong>지갑 연결</strong>
              <p>예치와 정산에 쓸 지갑을 확인합니다.</p>
            </div>
            <div className="flow-step">
              <span>02</span>
              <strong>설계</strong>
              <p>작업을 단계로 나누고 금액과 완료 조건을 정합니다.</p>
            </div>
            <div className="flow-step">
              <span>03</span>
              <strong>예치</strong>
              <p>전체 후원금을 먼저 예치해야 제안이 나갑니다.</p>
            </div>
            <div className="flow-step">
              <span>04</span>
              <strong>검토</strong>
              <p>단계마다 제출된 결과를 보고 승인하거나 수정을 요청합니다.</p>
            </div>
            <div className="flow-step">
              <span>05</span>
              <strong>지급</strong>
              <p>승인한 금액을 개발자가 출금합니다.</p>
            </div>
          </div>
        </section>

        <section className="section-shell">
          <div className="section-head">
            <h2>후원의 원칙</h2>
          </div>
          <div className="card-grid">
            <article className="panel">
              <h3 className="panel-title">
                이력서가 아니라 고친 코드를 봅니다
              </h3>
            </article>
            <article className="panel">
              <h3 className="panel-title">
                전체를 맡기지 않고 단계로 나눠 지급합니다
              </h3>
            </article>
            <article className="panel">
              <h3 className="panel-title">결과물과 사람이 함께 남습니다</h3>
            </article>
          </div>
        </section>
      </div>
    </main>
  );
}
