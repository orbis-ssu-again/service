/**
 * GIDAN 심볼 — 기단(基壇).
 *
 * 한옥의 기단은 지대석 위에 면석을 쌓고 갑석으로 덮는다. 심볼도 같은 순서다:
 * 아래로 갈수록 넓어지는 세 켜의 면석 위에 갑석 한 장이 얹힌다. 켜마다 돌을
 * 나눈 세로 줄눈은 위아래가 어긋나게 두어(통줄눈 회피) 실제 석축처럼 읽힌다.
 *
 * `courses`를 주면 아래에서부터 그 수만큼만 채운다. 마일스톤 진행도를 그대로
 * 표시할 수 있어 로고가 UI 부품이 된다. 기본값은 전부 채운 정지 상태다.
 */

type BrandMarkProps = {
  /** 아래에서부터 채울 면석 켜 수(0–3). 생략하면 전부 채운다. */
  courses?: number;
  className?: string;
};

/** 각 켜의 돌. 인접한 켜끼리 줄눈이 겹치지 않도록 2/3/2로 나눴다. */
const COURSES = [
  // 위 켜부터. y는 위에서 아래로 내려간다.
  { y: 14, stones: [{ x: 12.5, w: 10.75 }, { x: 24.75, w: 10.75 }] },
  {
    y: 23.5,
    stones: [
      { x: 8.5, w: 9.33 },
      { x: 19.34, w: 9.33 },
      { x: 30.17, w: 9.33 },
    ],
  },
  { y: 33, stones: [{ x: 4.5, w: 18.75 }, { x: 24.75, w: 18.75 }] },
];

const COURSE_HEIGHT = 7.5;

export function BrandMark({ courses, className }: BrandMarkProps) {
  // 아래에서부터 채우므로 위 켜일수록 더 많은 진행을 요구한다.
  const filledFromBottom = courses ?? COURSES.length;

  return (
    <span
      aria-hidden="true"
      className={className ? `brand-mark ${className}` : "brand-mark"}
    >
      <svg focusable="false" viewBox="0 0 48 48">
        {/* 갑석 — 면석 위를 덮으며 좌우로 조금 내민다 */}
        <rect height="3.5" width="28" x="10" y="8.5" />
        {COURSES.map((course, index) =>
          course.stones.map((stone) => (
            <rect
              data-filled={COURSES.length - index <= filledFromBottom}
              height={COURSE_HEIGHT}
              key={`${course.y}-${stone.x}`}
              width={stone.w}
              x={stone.x}
              y={course.y}
            />
          )),
        )}
      </svg>
    </span>
  );
}
