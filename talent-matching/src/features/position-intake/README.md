# 작업지시서 2 · 스타트업 공고 수집과 갱신

기업 담당자가 `/company`에서 포지션을 직접 등록·확정하고, 협력 기업이 공유한 공고 JSON을 기존 등록 이력과 비교해 신규·변경·종료·중복·보완 필요를 미리 보는 기능입니다. 미리보기는 아무것도 저장하지 않으며, 변경 계획을 예약 배치에 적용하는 연결은 리드가 통합합니다.

## 구성

| 파일 | 역할 |
|---|---|
| [public/features/company.js](../../../public/features/company.js) | `/company` 채용요청 폼. 초안 저장 → 보완 질문 확인 → 현재 버전 확정 → 사명 공개 선택 |
| [public/features/position-intake.js](../../../public/features/position-intake.js) | 화면과 가져오기가 함께 쓰는 한국어 표기 변환, 시작일 해석, 보완 질문, 보상 표시 규칙 |
| [normalize.js](normalize.js) | 공고 한 건을 공통 포지션 필드로 변환 (`normalizePosting`) |
| [plan.js](plan.js) | 공고 파일과 등록 이력을 비교한 변경 계획 (`planImport`), 적용 후 이력 갱신 (`applyPlan`) |
| [cli.js](cli.js) | 로컬 미리보기 명령 |
| [examples/](examples) | 합성 기업 모래소프트·달빛데이터 공고와 등록 이력 |

## 협력 기업 공고 JSON (`orbis-partner-postings/0.1`)

```json
{
  "format": "orbis-partner-postings/0.1",
  "organization": { "source_id": "moraesoft", "name": "모래소프트" },
  "postings": [{
    "source_id": "MS-BE-001", "status": "open", "title": "주니어 백엔드 개발자",
    "duties": "주문 관리 서비스 API 구현", "role": "백엔드",
    "required_skills": ["Java"], "preferred_skills": ["Spring Boot"],
    "experience_years": { "min": 1, "max": 2 }, "employment": "정규직",
    "work_mode": "하이브리드", "region": "판교", "start_by": "2027-03-01",
    "compensation": { "public": true, "min": 38000000, "max": 46000000, "negotiable": true }
  }]
}
```

- 값은 공통 코드(`backend`, `hybrid` 등)나 한국어 표기(백엔드, 하이브리드, 판교 등) 모두 받습니다. 저장은 공통 코드로만 합니다.
- `status`는 `open`/`closed`(또는 채용중/마감)가 필요합니다. 없으면 초안을 만들지 않고 보완 필요로 표시합니다.
- 보상은 연 단위 세전 KRW 정수입니다. `public: false`면 액수를 다시 묻지 않고 보상 미공개로 표시합니다. 협의 여부를 주지 않으면 미확인으로 따로 표시합니다.
- 정확한 날짜가 아닌 시작일(예: 내년 초)은 미정으로 두고 확인 질문을 붙입니다. 확정은 막지 않습니다.
- 사전에 없는 기술명은 버리지 않고 보완 필요로 남깁니다.

## 비교 규칙

공고는 `조직 source_id / 공고 source_id`로 비교합니다. 그래서 다른 기업이 같은 공고 번호를 써도 서로의 포지션을 건드리지 않습니다.

| 표시 | 조건 | 적용 상태 |
|---|---|---|
| 신규 | 등록 이력에 없는 채용 중 공고 | 적용 대기 (확정을 막는 보완이 있으면 보완 후 적용) |
| 변경 | 등록된 공고의 정리 결과가 달라짐. 바뀐 항목을 표시하고 같은 포지션을 갱신 | 적용 대기 |
| 종료 | 등록된 공고가 마감으로 바뀜. **매칭 중단 대상** | 적용 대기 |
| 중복 | 변경 없는 재수집, 같은 파일 안의 같은 공고, 이미 종료된 공고 | 적용 없음 |
| 제외 | 등록되지 않은 종료 공고 | 적용 없음 |
| 보완 필요 | 채용 상태·식별자·기업 연결 누락 또는 확정을 막는 항목 | 보완 후 적용 |

파일에서 빠진 공고를 종료로 추정하지 않습니다. 종료는 협력 기업이 `closed`로 알려준 경우만 처리합니다.

## 시연

Node.js 22 이상, `talent-matching` 폴더에서 실행합니다.

**재수집 → 변경 내역 확인**

```sh
# 첫 수집: 세 공고 모두 신규 · 적용 대기
npm run intake:preview -- src/features/position-intake/examples/moraesoft-postings-v1.json --registry src/features/position-intake/examples/registry-initial.json

# v1 적용 후 재수집: 변경 1 · 종료 1 · 중복 2 · 신규 2(보완 필요 2)
npm run intake:preview -- src/features/position-intake/examples/moraesoft-postings-v2.json --registry src/features/position-intake/examples/registry-after-v1.json

# 달빛데이터: 같은 공고 번호라도 모래소프트 포지션과 섞이지 않음, 상태 누락은 보완 필요
npm run intake:preview -- src/features/position-intake/examples/moondata-postings.json --registry src/features/position-intake/examples/registry-after-v1.json
```

`--json`을 붙이면 리드가 배치에 넘길 변경 계획(`orbis-intake-plan/0.1`)을 그대로 출력합니다.

**등록 → 확정 → 조건 변경 또는 종료**

1. `npm start` 후 [/company](http://127.0.0.1:4310/company)를 열고 왼쪽에서 **모래소프트**를 고릅니다.
2. **채용요청 추가** → 포지션 이름, 담당 업무, 직무 백엔드, 정규직, 필수 Java·우대 Spring, 경력 1~2년, 하이브리드·판교, 시작 시기 `내년 초`를 입력하고 **초안 저장**합니다. 시작 시기 확인 질문과 보상 미공개·협의 여부 미확인 표시가 나옵니다.
3. **현재 버전 확정** → **사명 공개 허용**을 누르면 확인 완료·사명 공개 허용이 표시됩니다.
4. 필수 기술에 SQL을 추가하고 **초안 저장**하면 **재확인 필요 · 확인한 버전 N**으로 바뀌고, 사명 공개도 새 버전 기준으로 다시 선택해야 합니다.
5. 채용 상태를 **채용 종료**로 바꿔 저장·확정하면 목록에 종료로 표시되고 매칭 대상에서 빠집니다.
6. **달빛데이터**로 바꾸면 모래소프트 포지션이 목록에 나오지 않습니다.

## 리드 통합 지점

- `planImport({ file, registry })`의 `items` 중 `apply_state: 'pending'`만 반영합니다. `new`는 `position.create` 후 `fields` 저장, `update`는 `position_id`에 `fields` 저장, `close`는 `status: 'closed'` 저장과 해당 포지션 매칭 중단입니다. 기업 확인 상태(확정)는 기존 `position.confirm` 흐름을 따릅니다.
- 반영이 끝나면 `applyPlan(registry, plan, { [key]: 새 position_id })`로 등록 이력을 갱신해 저장합니다. 미리보기와 `planImport`는 이력을 바꾸지 않습니다.
- 공고 파일 형식은 한 가지(`orbis-partner-postings/0.1`)만 지원합니다. 다른 협력 기업 형식은 이 형식으로 바꾸는 변환기를 따로 둡니다.

## 테스트

```sh
node --test test/position-intake.test.js
```

분류(Java 필수·Spring 우대·1~2년·판교 하이브리드), `내년 초` 미정 처리, 상태 누락, 보상 미공개, 차별 표현·미등록 기술, 재수집 구분, 조직 격리, 미리보기 명령, 등록→확정→수정 재확인→종료와 다른 기업 조회 차단을 확인합니다.
