# GIDAN

> A foundation for builders. Built on GIWA.

GIDAN은 **GIWA 생태계에 필요한 오픈소스 기능을 검증 가능한 개발 퀘스트로 전환하고, 대학생 개발자의 실제 기여와 단계별 후원을 연결하는 GIWA-native 빌더 플랫폼**입니다.

초기에는 GIWA 생태계의 구체적인 개발 수요에 집중합니다. 이후에는 일반 기업과 공공기관도 자신들이 사용하거나 의존하는 오픈소스의 개선 과제를 후원할 수 있도록 확장합니다. 후원사의 범위는 넓어지지만, 정산과 신뢰 기록의 기반 체인은 GIWA로 유지합니다.

## 제품 원칙

- 사용자가 실제로 필요로 하는 기능만 퀘스트로 만듭니다.
- 학생을 저비용 노동력이나 불특정 다수의 무료 시안 제출자로 취급하지 않습니다.
- 공개 모집은 게시 전에, 직접 제안은 개발자에게 전달하기 전에 후원금 전액을
  확보하고 합의된 마일스톤의 완료에 따라 지급합니다.
- AI는 증거 정리와 검토를 보조하지만 선발·지급을 단독으로 결정하지 않습니다.
- 개인정보와 자격 증빙 원본은 온체인에 올리지 않습니다.
- 공개 저장소라는 사실만으로 오픈소스로 간주하지 않고, 명시적인 라이선스를 요구합니다.
- MVP에서는 토큰·DAO·NFT보다 실제 PR, 리뷰, 승인, 지급 경험에 집중합니다.

## 후원 대상

GIDAN의 개발자 후원 대상은 아래 두 범주로 제한합니다.

1. 현재 대학교에 재학 중인 개발자
2. 대학교 졸업일로부터 1년 이내인 개발자

자격은 각 퀘스트에 지원하는 시점을 기준으로 검증합니다. 졸업자는 지원일이 졸업일로부터 365일 이내여야 합니다. 지원 당시 검증을 통과해 선정된 개발자는 수행 중 자격 기간이 지나더라도 이미 합의한 마일스톤과 지급 권리를 잃지 않습니다.

재학·졸업 증빙의 인정 범위, 휴학 상태, 해외 대학, 편입·수료·졸업예정 상태 등 세부 규칙은 별도의 검증 정책으로 버전 관리합니다. 증빙 원본은 접근이 제한된 저장소에 보관하고, 검증 상태는 `pending`, `verified`, `expired`, `rejected`로 관리할 예정입니다.

## 초기 참여자

### 대학생 개발자

- 실제 오픈소스 기능을 구현하고 공개된 PR과 리뷰 기록을 포트폴리오로 남깁니다.
- 마일스톤을 완료할 때마다 생활비 성격의 후원을 받습니다.
- 단순 커밋 수가 아닌 코드, 테스트, 리뷰 반영, 문서화 등 실제 기여를 증명합니다.

### GIWA 생태계 후원사

- GIWA 운영 주체, Wallet 팀, 생태계 프로젝트, 인프라 파트너와 커뮤니티가 우선 후원사가 됩니다.
- GIWA SDK, Wallet in-app UX, Dojang/Verified Address 모듈, up.id 연동, Flashblocks 활용 도구, OP Stack 모니터링, 컨트랙트 템플릿, 문서와 예제 같은 실제 수요를 퀘스트로 제안합니다.
- 필요한 결과물을 얻는 동시에 새로운 GIWA 빌더를 육성하고 발견합니다.

### 향후 후원사

일반 기업과 공공기관도 다음과 같은 공개 가치를 가진 과제를 후원할 수 있습니다.

- 기업이 실제로 의존하는 오픈소스의 기능·보안·접근성 개선
- 기업이 공개한 SDK, 개발 도구, 데이터·관측 도구의 개선
- GIWA 연동 모듈과 온보딩 도구
- 대학·공공기관이 필요한 공익형 오픈소스
- 채용 전형이 아닌, 결과와 보상이 분리된 인재 후원 프로그램

## 퀘스트 진입 방식

GIDAN은 두 가지 발견 경로를 제공하지만, 선정 이후에는 동일한 GIWA 에스크로
계약으로 합쳐집니다.

### 개발자 목록 직접 제안

1. 후원사가 공개 개발자 목록에서 한 명을 선택하고 조건과 마일스톤을 작성합니다.
2. 전액 예치가 확인된 뒤에만 해당 개발자에게 제안이 전달됩니다.
3. 개발자가 지정 지갑으로 수락하면 계약이 활성화되고, 거절하면 작업은 시작되지 않습니다.

### 공개 Open RFP

1. 후원사가 문제, 사용자, 수용 기준, 마일스톤, 예산, 라이선스와 유지보수 범위를 작성합니다.
2. 후원금 전액이 GIWA 에스크로에 확인된 뒤 모집 글을 공개합니다.
3. 자격 검증을 통과한 개발자가 구현 계획과 일정 중심의 제안서를 비공개로 제출합니다.
4. 후원사는 자신이 만든 퀘스트의 지원자만 확인하고 한 명을 선정합니다.
5. 선정된 개발자가 지정 지갑으로 수락하면 계약이 활성화됩니다.

두 경로 모두 개발자는 공개 저장소에서 PR, 테스트, 문서와 리뷰 반영 기록을
남깁니다. 마일스톤 제출 후 후원사는 승인, 수정 요청 또는 의도적인 분쟁 제기를
선택합니다. 승인은 해당 후원금을 지급 가능 상태로 만들고, 분쟁은 양측 중 한
명이 직접 온체인에 신고한 경우에만 시작됩니다. GIDAN 관리자는 분쟁 중인
마일스톤 금액만 판단하며 AI는 관리자에게 근거가 연결된 비구속적 요약만
제공합니다.

기존 오픈소스 저장소의 작은 이슈는 공개 기여형 퀘스트로 운영할 수 있습니다. 특허 출원, 보안 취약점, 공개 전 제품 기능처럼 공개가 곤란한 작업은 장기적으로 지연 공개 또는 보안 비공개 절차를 둘 수 있지만 MVP 범위에는 포함하지 않습니다.

## 오픈소스와 권리 정책

- 기본값은 개발자가 저작권을 보유하고 해당 저장소의 오픈소스 라이선스로 결과물을 제공하는 방식입니다.
- 후원사는 같은 라이선스 아래 결과물을 사용·수정·배포할 수 있습니다.
- 저장소에는 개발 시작 전에 SPDX 식별자를 포함한 라이선스를 명시해야 합니다.
- 기존 코드, 제3자 의존성, 공동저작물과 생성형 AI 사용 여부를 제안·검토 단계에서 기록합니다.
- 독점적 권리가 필요한 과제는 기본 퀘스트와 분리된 개별 계약 및 권리 검토가 필요하며, MVP에서는 받지 않습니다.

## GIWA를 사용하는 이유

GIWA는 제품의 장식적인 요소가 아니라 아래 신뢰 경계에 사용합니다.

- 후원금 사전 예치와 마일스톤별 지급
- 퀘스트 조건 버전, 승인, 지급 및 분쟁 상태의 변경 저항성 있는 기록
- GitHub 증거와 오프체인 계약 문서의 해시 앵커
- Dojang Verified Address를 통한 개발자 지갑의 신원확인 상태 검증
- `up.id`를 통한 사람이 읽기 쉬운 계약 상대방 표시
- Flashblocks를 이용한 빠른 트랜잭션 피드백과 Explorer 기반 직접 검증
- Safe 다중서명을 이용한 분쟁 판정 및 관리자 권한 보호
- 향후 PII 없는 대학생 자격·기여 완료 EAS attestations
- 향후 GIWA Wallet 안에서 퀘스트 추천, 진행 상태와 지급 내역 확인

MVP는 GIWA Sepolia에서 동작하는 하나의 수직 흐름을 목표로 합니다:
**지갑·Dojang 확인 → 대학생 자격·GitHub 평가 → 퀘스트 생성 → 후원금 예치 →
제안·선정 → PR 증거 제출 → 승인 또는 분쟁 → 지급 → 탐색기 확인**.

Dojang은 신원확인된 개인 지갑임을 증명하지만 대학생 자격 자체를 증명하지
않습니다. 대학생 자격은 MVP에서 GIDAN이 별도로 검토하며, 개인정보와 증빙
원본은 Supabase의 비공개 경계에 둡니다. GIWA Sepolia 데모에서
`TESTNET FAUCET` attester를 사용한 결과는 `Dojang 테스트 인증`으로 표시하며
UPBIT KOREA의 실제 KYC로 표현하지 않습니다.

## 온체인과 오프체인 경계

### GIWA 온체인

- 퀘스트 식별자와 조건 버전 해시
- 에스크로 금액과 마일스톤 상태
- 승인·분쟁·지급 이벤트
- 필요한 최소한의 증거 해시

### Supabase 오프체인

- 사용자와 후원사 계정
- 대학생 자격 상태와 접근 제한된 증빙
- 퀘스트 상세 요구사항과 비공개 제안서
- GitHub PR, 리뷰, 테스트와 AI 분석 결과
- 알림, 운영 로그와 온체인 이벤트 조회용 데이터

소스 코드, 개인정보, 재학·졸업 증빙 원본, 보안 취약점과 긴 계약 문서는 온체인에 저장하지 않습니다.

## AI 평가 원칙

AI는 커밋 수를 점수화하는 심판이 아닙니다. 다음 증거를 사람이 빠르게 검토하도록 돕습니다.

- 요구사항과 변경 코드의 연결
- 테스트 추가 및 통과 여부
- 코드 리뷰 지적과 반영 과정
- 문서화와 재현 가능한 실행 방법
- 의미 없는 커밋 분할, 복사 코드와 라이선스 위험 신호

모든 분석에는 근거 링크와 설명을 제공하며, 최종 선정·승인·지급·분쟁 결정은 권한을 가진 사람이 수행합니다.

## MVP 범위

- GIWA 생태계 후원사와 소수 대학생 개발자로 시작하는 운영형 코호트
- 대학생 자격 상태 모델과 향후 검증 로직을 위한 데이터 경계
- 공개 목록 및 계약 수락 시 GIWA Dojang Verified Address 재검증
- 선택적인 `up.id` 표시와 실제 지갑 주소 병기
- Open RFP 퀘스트, 비공개 제안, 한 명의 개발자 선정
- 개발자 목록에서 보내는 전액 예치 직접 제안
- 후원사 전용 지원자 목록과 한 명의 개발자 선정
- 공개 GitHub 저장소 기반 마일스톤 증거 제출
- GIWA Sepolia 에스크로와 단계별 지급
- Flashblocks 진행 표시, confirmed receipt와 Explorer 검증
- 수정 요청, 의도적 분쟁 신고, 관리자 판정과 온체인 정산
- Safe 다중서명 관리자·중재자 권한
- 설명 가능한 AI 보조 검토
- Vercel 배포와 Supabase Auth, Postgres, Storage

초기 성공 지표는 트랜잭션 수가 아니라 게시된 실제 수요, 자격 검증을 통과한 지원자, 선정 후 완료율, PR 병합률, 지급 완료 시간, 재후원율입니다.

## 기술 구조

```text
app/                     Next.js App Router 웹과 API
lib/supabase/            브라우저·서버·관리자 Supabase 클라이언트
supabase/migrations/     PostgreSQL 스키마와 RLS 정책
services/
  api/                   제품 워크플로와 권한 경계
  evaluation-worker/     GitHub 수집과 AI 평가 작업
  indexer/               GIWA 컨트랙트 이벤트 조회 모델
packages/
  domain/                퀘스트, 자격, 마일스톤과 지급 규칙
  database/              데이터 접근 계층
  github/                GitHub 연동
  evaluation/            기여 품질 평가
  blockchain/            GIWA, Dojang, up.id, Flashblocks와 정산 어댑터
contracts/               Dojang을 직접 확인하는 단일 에스크로·마일스톤 컨트랙트
infrastructure/          배포·운영 설정
```

웹과 API는 Vercel에 배포하고, Supabase는 Auth·Postgres·비공개 증빙 Storage를 담당합니다. GIWA 스마트 컨트랙트가 자금과 정산 상태의 원장이며 Supabase는 검색과 제품 UX를 위한 조회 모델을 유지합니다.

## 로컬 실행

Node.js 22.13 이상과 pnpm이 필요합니다.

```bash
git clone https://github.com/orbis-ssu-again/service.git
cd service
pnpm install --frozen-lockfile
cp .env.example .env.local
pnpm dev
```

GitHub 개발자 흐름을 시작하기 전에 `.env.example`의 Supabase 환경변수를
`.env.local`에 설정합니다. GitHub OAuth App의 Client ID와 Client Secret은 각
개발자의 로컬 환경이 아니라 공유 Supabase 프로젝트에 한 번만 등록합니다.

```dotenv
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=
SUPABASE_SECRET_KEY=
POSTGRES_URL_NON_POOLING=
```

`NEXT_PUBLIC_` 값은 브라우저에 포함될 수 있는 공개 설정입니다. `SUPABASE_SECRET_KEY`와 Postgres 연결 문자열은 서버 전용이며 저장소에 커밋하면 안 됩니다.

GitHub OAuth App에는 Supabase Auth callback URL을 등록하고, 애플리케이션
callback URL은 Supabase의 redirect allow list에 등록합니다. 정확한 URL과
구현된 보안·제출 흐름은
[`packages/github/README.md`](packages/github/README.md)를 참고하세요.

Supabase 연결 상태는 개발 서버 실행 후 `GET /api/health/supabase`에서 확인할 수 있습니다. 초기 스키마는 [`supabase/migrations`](supabase/migrations)의 SQL을 Supabase 프로젝트에 적용합니다.

## Vercel + Supabase 연결

1. 저장소를 Vercel 프로젝트에 연결합니다.
2. Supabase 프로젝트의 URL과 publishable key를 Vercel 환경 변수에 등록합니다.
3. 관리자 기능이 필요할 때만 secret key를 서버 전용 환경 변수로 등록합니다.
4. 로컬에서는 `.env.example`을 복사해 `.env.local`을 만들고 실제 값을 채웁니다.
5. 지정된 migration 담당자만 `supabase db push`로 검토된 migration을
   순서대로 적용합니다. 공유 스키마는 SQL Editor에서 직접 변경하지 않습니다.
6. `pnpm test`와 `/api/health/supabase`로 연결을 검증합니다.

### 배포 정책

- Vercel Production Branch는 `main`입니다.
- `vercel.json`에서 `main` 외 모든 브랜치의 Git 배포를 비활성화합니다.
- `dev`와 기능 브랜치는 GitHub에서 코드 리뷰와 통합 테스트에 사용하되 Vercel Preview를 생성하지 않습니다.
- Production 환경 변수는 Vercel의 Production 범위에만 등록합니다.
- 검증된 변경사항을 `main`에 병합하거나 푸시할 때만 운영 배포가 시작됩니다.

## 현재 배포 상태

문서보다 이 표와 체인이 권위다.

| 항목 | 값 |
| --- | --- |
| 네트워크 | GIWA Sepolia (chain id 91342) |
| `GidanMilestoneEscrowV1` | [`0xe370F81D…1eef`](https://sepolia-explorer.giwa.io/address/0xe370F81D5EE57662F92D5487EDb0940Ee1ea1eef?tab=contract) — 배포·등록·소스 검증 완료 |
| GIDAN Safe | `0x2b0e54Acf1FcdA0353ad6f3116C55Cf0791b5EB1` — admin·arbiter·pauser. **현재 1-of-1** |
| Supabase migration | 29개 전부 적용 |
| 사용자 흐름 | **아직 한 번도 실행된 적 없음.** 계약 0건, 지갑 0건, 체인 이벤트 0건 |

배선은 검증됐고 제품 흐름은 미검증이다.

## 추가 문서

- [기술 백서](docs/whitepaper.md) — 제품 아키텍처, 온·오프체인 경계, 컨트랙트가
  강제하는 신뢰 경계, 상태 머신, 현재 상태

계획·감사·인수인계 문서는 내부 작업 문서로 저장소에 두지 않는다.
