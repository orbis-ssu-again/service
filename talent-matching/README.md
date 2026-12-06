# ORBIS 채용 매칭 · 공통 개발 앱

ORBIS는 기업·구직자 수집과 매칭 후 양측 연락을 두 배치로 실행합니다. 로컬 데모와 초대형 파일럿을 별도 환경으로 운영합니다. 파일럿에서는 참가자가 확인한 프로필과 공고를 사용하고, 적합한 쌍에 제안을 게시합니다. [파일럿 실행과 운영](docs/채용에이전트/파일럿_운영.md)

- [Cloudflare Workers·Supabase 연결과 실동작 검수](docs/채용에이전트/Cloudflare_Supabase_연동.md)
- [Vercel·Supabase 연결과 실동작 검수](docs/채용에이전트/Vercel_Supabase_연동.md)
- [Google Cloud 배포 구성과 검수](docs/채용에이전트/클라우드_배포.md)

## 실행

Node.js 22 이상이 필요합니다. 프로젝트 루트에서 실행합니다.

```sh
npm start
npm test
```

## 기본 화면과 예약 실행

- [자동화 대시보드](http://127.0.0.1:4310/)에서 마지막·다음 실행 시각, 수집 결과, 매칭 제외 사유, 모의 발송과 구독 신청을 확인합니다. 예약 실행을 일시중지·재개하거나 두 배치를 직접 실행할 수 있습니다.
- [기업 구독 신청](http://127.0.0.1:4310/subscribe)에서 기업명·담당자 이메일·채용 포지션을 접수합니다. 초기 매칭 제안은 무료이고, 실제 입사 후 기업 성공 수수료와 반복 채용을 위한 기업 구독을 안내합니다. 신청은 상담 접수이며 요금은 기업과 협의합니다.

`npm start`가 실행되는 동안 수집은 기본 60분, 매칭·연락은 15분 주기로 실행됩니다. 아직 이력이 없으면 부팅 시 수집부터 실행합니다. `ORBIS_COLLECT_MINUTES`, `ORBIS_OUTREACH_MINUTES`, `ORBIS_PORT`로 주기와 포트를 바꿀 수 있습니다. 포트별 `.data/demo-<포트>.json`에 실행·발송 이력과 신청을 저장합니다. 서버를 다시 시작해도 같은 구직자–포지션 쌍에는 중복 발송하지 않습니다.

## 팀원별 작업지시서

세 팀원은 구직자 수집, 스타트업 공고 관리, 피드백 분석을 각각 화면부터 검수까지 맡습니다. 리드는 공통 배치와 데이터 계약, 저장·권한, 발송, 추천 기준 변경, 기본 화면 두 개를 관리합니다.

1. [구직자 참여와 수집](docs/채용에이전트/팀원_작업요청서/기능별_배정/01_구직자_참여와_수집.md)
2. [스타트업 공고 수집과 갱신](docs/채용에이전트/팀원_작업요청서/기능별_배정/02_스타트업_공고_수집과_갱신.md)
3. [매칭 응답과 성과 분석](docs/채용에이전트/팀원_작업요청서/기능별_배정/03_매칭_응답과_성과_분석.md)

## 등록·동의·연결 개발 경로

아래 세 경로는 등록·동의·연결을 개별 검증하는 내부 개발용입니다. 모의 API는 메모리에서만 동작하고 **매칭·운영 → 운영자 → 모의 데이터 초기화**에서 초기 상태로 돌아갑니다.

| 담당 | 화면과 시작 계정 | 편집 파일 |
|---|---|---|
| 1. 구직자 등록 | [/candidate](http://127.0.0.1:4310/candidate) · 구직자 5(등록 전), 구직자 1(완료 예시) | [candidate.js](public/features/candidate.js) |
| 2. 기업 채용요청 | [/company](http://127.0.0.1:4310/company) · 모래소프트 | [company.js](public/features/company.js) |
| 3. 매칭·운영 | [/matches](http://127.0.0.1:4310/matches) · 운영자, 구직자 1, 모래소프트 | [matches.js](public/features/matches.js) |

팀별 파일은 `export async function mount(root, { api })`를 제공합니다. `api.actor`, `api.mode`, `api.noticeVersion`, `api.read(operation, args)`, `api.write(operation, args, operationId?)`를 사용합니다. 공통 API 클라이언트에서 세션을 처리합니다. 디자인 공통 요소는 [ui.js](public/ui.js), 값과 상태 사전은 [contract.js](public/contract.js)를 사용합니다.

- [구직자 등록과 모집 채널 JSON 미리보기](src/features/candidate-intake/README.md)
- [API 계약과 시연 순서](docs/채용에이전트/API_연동.md)
- [사업·제품 기획안](docs/채용에이전트/ORBIS_사업·제품_기획안.md)
- [응답 기록과 기준별 성과 비교 시연](src/features/match-feedback/README.md)

## 공통 로직의 위치

- [server.js](src/server.js)에서 로컬 정적 앱, 데모 세션, HTTP API와 단일 프로세스 파일 저장을 처리합니다.
- [records.js](src/core/records.js)에서 스키마, 기술 별칭, 확인 가능 여부와 기준본 버전을 검증합니다.
- [matching.js](src/core/matching.js)에서 확인된 최신 기준본만 매칭에 반영하고 필수 조건별 결과를 계산합니다.
- [automation.js](src/core/automation.js)에서 배치용 목록, 재실행 중복 확인, 양측 모의 발송 기록, 구독 접수를 관리합니다.
- [policy.js](src/core/policy.js)와 [service.js](src/core/service.js)에서 역할별 응답, 공개 동의, 중지·철회, 연결과 작업 ID 재처리를 검증합니다.

로컬 데모는 루프백 주소와 합성 계정을 사용합니다. 초대형 파일럿은 참가자 인증, 앱 내 제안, 동의 기반 이메일 알림, 성과 기록, 기업 구독 상담을 제공합니다.

## UI 레퍼런스

- [Anthropic frontend-design](https://www.skills.sh/anthropics/skills/frontend-design)은 제품과 사용자에 맞게 화면 계층과 시각 방향을 정하는 데 참고했습니다. 확인 시점 설치 수는 약 120만 건입니다. 설치 명령은 `npx skills add https://github.com/anthropics/skills --skill frontend-design`입니다.
- [Tabler GitHub](https://github.com/tabler/tabler)와 [공식 데모](https://preview.tabler.io/)에서 운영 지표와 상태, 최근 실행을 나누는 정보 구조를 참고했습니다.
- [Pinterest 색상 가이드](https://guide.pinterest.com/design/color-palette-for-restaurant-website/)의 짙은 녹색·밝은 중립색 조합과 단일 강조색 적용 방식을 참고했습니다. 구독 페이지 사진은 ORBIS 데모용으로 제작했습니다.
