# ORBIS 팀원용 API 연동

## 요청 형식

저장형은 `POST /api/<operation>`, 모의 환경은 `POST /mock/<operation>`을 씁니다. 역할 및 조직 범위는 로그인한 서버 세션으로 판단합니다. 화면에서는 공통 클라이언트를 사용하면 경로와 세션 헤더를 직접 구성할 필요가 없습니다.

```js
const draft = await api.read('candidate.readDraft');
const saved = await api.write('candidate.saveDraft', {
  version: draft.version,
  fields: { ...draft.fields, available_from: { status: 'confirmed', value: '2027-01-25' } },
});
await api.write('candidate.confirm', { version: saved.version });
await api.write('consent.record', {
  version: saved.version,
  purpose: 'internal_match',
  notice_version: api.noticeVersion,
  decision: 'granted',
});
const confirmedDraft = await api.read('candidate.readDraft');
```

HTTP 응답은 `{ "data": ... }` 또는 `{ "error": { "code": "...", "message": "...", "details": ... } }` 형식입니다. 공통 클라이언트는 `data`를 반환하고 오류는 `status`, `code`, `details`가 있는 예외로 돌려줍니다. 직접 호출할 경우 `demo.signIn`에 합성 `account_id`를 넣고 응답 `token`을 `Authorization: Bearer <token>`으로 보냅니다. 토큰은 받은 환경에서만 유효합니다.

## 화면과 작업

| 작업 | 입력과 상태 | 사용 계정 |
|---|---|---|
| `candidate.readDraft`, `candidate.saveDraft`, `candidate.confirm` | 저장은 `{ version, fields }`, 확인은 `{ version }`. 읽기는 현재 `fields`, `version`, `confirmed_version`, `confirmation_issues`, `handoff`를 반환 | 구직자 |
| `position.list`, `position.create` | 목록은 내 조직 것만 반환. 생성은 새 초안 ID 반환 | 기업 |
| `position.readDraft`, `position.saveDraft`, `position.confirm` | 구직자 기준본과 같은 버전 방식에 `position_id` 추가 | 해당 기업 |
| `consent.record` | `{ purpose, decision: 'granted' 또는 'declined', notice_version }`과 해당 범위. 수집·이용 `collection`과 내부 매칭 `internal_match`에는 `version`, 사명 공개 `company_name`에는 `version`과 `position_id` 사용 | 해당 정보 당사자 |
| `match.list`, `match.detail` | 선택적 `view_as`는 세션 역할과 일치해야 함. 상세는 `match_id` 필요. 화면은 반환 필드와 `allowed_actions`를 사용 | 구직자, 기업, 운영자 |
| `match.expressInterest` | `interest: 'interested' 또는 'declined'` | 본인 매칭의 구직자, 요약을 볼 수 있는 해당 기업 |
| `match.requestShare` | `purpose: 'summary_share' 또는 'identity_share'`. 준비 후 구직자 상세에서 `disclosure_requests` 반환 | 운영자 |
| `consent.record` · 매칭별 공개 | 위 공개 목적, `decision`, `notice_version`, 구직자가 고른 `fields`. 기업·포지션·미리보기는 `disclosure_requests`에 표시 | 해당 구직자 |
| `match.review` | `action: 'approve_summary', 'approve_connection', 'request_clarification'`. 보완 요청은 `assignee: 'candidate'`와 `check_key` 추가 | 운영자 |
| `match.connect`, `match.recordOutcome` | 연결은 현재 승인과 동의를 다시 검사한 뒤 `status: 'simulated'` 반환. 결과는 `outcome: 'interview_scheduled', 'interview_held', 'hired', 'closed'` | 운영자 |
| `match.recordFeedback` | 매칭 및 양측 버전, `criteria_version`, `type`, `reported_by`, `reason`, UTC `occurred_at`(생략 시 서버 시각). 성공 응답에 `event`와 `duplicate` 포함. 이전 버전의 결과도 운영자용 매칭 조회의 `feedback_timeline`에 남음 | 운영자 |
| `match.feedbackSummary` | `role`, `observation_days`(7·14·30), `dataset`(`live`·`example`)으로 기준 버전별 집계. 기본값은 백엔드, 14일, 데모 기록. `batch.status.feedback`에도 기본 집계 포함 | 운영자 |
| `protection.withdraw` | `purpose`와 대상. 후보자·기업의 기준본 범위는 위 동의 목적과 동일하고 매칭 공개 범위에는 `match_id` 사용. 철회에는 이전 버전 때문에 차단되지 않도록 버전을 강제하지 않음 | 해당 정보 당사자 |
| `protection.request`, `protection.status`, `protection.resolve`, `protection.stop` | 정정·삭제 요청 `action: 'correction' 또는 'deletion'`과 기업의 경우 `position_id`. 운영자는 목록 확인, `request_id`로 모의 처리 확정, `paused`로 신규 공개·연결 중지·재개 | 요청은 구직자·기업, 나머지는 운영자 |

매칭 변경 요청과 매칭별 공개 동의에는 `{ match_id, candidate_version, position_version }`를 전달합니다. 위 변경 작업에는 `operation_id`가 필요하며 `api.write`가 기본으로 생성합니다. 네트워크 오류로 같은 변경을 재시도할 때는 같은 ID를 넘깁니다. `replayed: true`는 앞선 요청의 응답입니다. 최신 표시와 권한은 조회 API로 다시 확인합니다.

`fields` 저장은 **전체 구조화 필드**를 전달합니다. 빈 초안과 입력 예시는 읽기 API로 확인할 수 있습니다. 조건은 `{ status: 'confirmed', value: ... }` 혹은 `{ status: 'unanswered' }`처럼 검증 상태와 값을 사용합니다. 기술 별칭은 서버가 정규화합니다. 후보자 증빙은 `{ id, skills, description }`으로 받고 자체 신고 근거로 기록합니다. 보상 범위는 연 단위 세전 KRW 정수인 `{ min, max }`, 경력 범위는 개월 수입니다. 시작일은 `YYYY-MM-DD`입니다.

`VALIDATION_REQUIRED`는 보완 필드, `CONSENT_REQUIRED`는 필요한 동의, `STALE_VERSION`은 새 기준본 조회, `ACTION_BLOCKED`는 현재 상태의 차단, `DELIVERY_UNCONFIRMED`는 모의 전달 확인 실패를 뜻합니다. 다른 조직과 공유 전 매칭의 상세는 `NOT_FOUND`를 돌려줍니다. 식별 정보는 연결 완료 이후 동의한 필드로 제한됩니다.

## 브라우저 시연

1. 화면 왼쪽에서 **초기화 가능한 모의 API**를 선택하고 매칭·운영에 들어갑니다. 운영자에서 `candidate-1 · position-a`에 **요약 동의 요청**을 누릅니다.
2. 구직자 1로 바꿔 요약 항목을 허용하고 **관심 있음**을 누릅니다. 운영자로 돌아가 **요약 공개 승인**을 누른 뒤 모래소프트로 전환해 **관심 있음**을 누릅니다.
3. 운영자에서 **신원 동의 요청**을 누르고, 구직자 1에서 원하는 항목을 선택해 허용합니다. 운영자에서 **연결 검토 승인 → 모의 연결 → 면접 진행 기록**을 누릅니다.
4. 모래소프트에서 허용된 항목과 면접 결과를 확인합니다. 달빛데이터에는 해당 매칭이 표시되지 않습니다. 구직자 1에서 **신원 제공 철회**를 누르면 모래소프트 화면에서 연락처가 사라지고 운영자 후속 처리에 기록됩니다.
5. 전달 실패를 확인할 때는 연결 직전 운영자에서 **다음 연결을 실패 상태로**를 설정합니다. 완료가 표시되지 않는 것을 확인한 뒤 **연결 오류 해제** 후 다시 실행합니다.

`npm test`는 별도의 임시 HTTP 서버와 합성 데이터에서 역할 격리, 등록·버전, 동의, 모의 전달, 철회와 저장 복원을 확인합니다. 초기화와 오류 설정은 운영자가 모의 API에서만 사용할 수 있습니다. 코드 호출 이름은 `demo.reset`, `demo.deliveryFault`입니다.
