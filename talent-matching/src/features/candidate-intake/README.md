# 구직자 등록과 모집 채널 가져오기

## 등록 → 확인 → 매칭 참여

1. Node.js 22 이상에서 `talent-matching` 폴더로 이동해 `node src/server.js`를 실행합니다. [구직자 프로필](http://127.0.0.1:4310/candidate)에서 **저장형 데모 API**와 **구직자 5 · 등록 전**을 선택합니다.
2. **수집·이용 허용**을 누릅니다. 구직 의향은 **구직 중**, 희망 직무는 **값 입력 → 백엔드**, 기술은 **값 입력 → Java, JS**, 실무 기간은 **값 입력 → 0**, 근무 방식은 **값 입력 → 하이브리드**, 입사 가능일은 **미정**을 선택합니다. 제외 기업과 이미 지원한 포지션이 없으면 각각 **해당 없음**을 선택합니다. **프로젝트 작업 추가**에서 개인 프로젝트에서 직접 맡은 작업을 입력합니다.
3. **초안 저장** 후 페이지를 새로고침합니다. 저장된 정리본에서 Java와 JavaScript, 0개월, 미정, 프로젝트 작업을 확인합니다.
4. **현재 버전 확인 → 내부 매칭 참여**를 누릅니다. 현재 버전의 내부 매칭 동의와 인계 완료가 표시됩니다. 다시 수정해 저장하면 재확인과 새 버전의 매칭 동의가 필요합니다. **구직자 1**을 선택하면 확인된 예시를 볼 수 있습니다.

## 가져오기 → 중복·보완 확인

```sh
node src/features/candidate-intake/cli.js src/features/candidate-intake/examples/partner-export.json --history src/features/candidate-intake/examples/processed-history.json
node --test
```

합성 예시는 **유효 1건, 보완 필요 1건, 중복 3건**을 표시합니다. 같은 파일에서 반복된 출처 참조는 모든 행을 보류해 서로 다른 프로필이나 동의 값 중 하나가 임의로 선택되는 것을 방지합니다. 처리 이력에 있는 참조도 중복으로 표시합니다. 명령에 `--json`을 붙이면 배치 연동용 객체를 출력합니다.

## 모집 채널 JSON 형식

[합성 파일](examples/partner-export.json)은 `format: "orbis-recruiting-candidates/0.1"`, `notice_version`, `records`를 가진 객체입니다. 리드가 제공하는 [처리 이력](examples/processed-history.json)은 `processed_source_refs`에 문자열을 담습니다. 양쪽의 참조는 앞뒤 공백을 제거한 뒤 대소문자를 구분해 비교합니다. 참조는 채널을 포함한 안정적인 식별자로 준비합니다.

각 구직자 레코드는 다음 값을 사용합니다.

| 항목 | 값 |
| --- | --- |
| `source_ref`, `intent` | 출처 참조 문자열, `active` / `inactive` / `undecided` |
| `role`, `skills` | 공통 직무 코드 하나 또는 배열, 기술 문자열 배열 |
| `experience_months`, `available_from` | 정수 개월 수, `YYYY-MM-DD` 또는 `undecided` / `미정` |
| `work_modes`, `employment`, `regions` | 공통 근무 방식·고용 형태·지역 코드 배열 |
| `excluded_org_ids`, `prior_position_ids` | 기업·포지션 ID 배열. 해당 사항이 없다고 본인이 답한 경우 빈 배열 |
| `evidence` | 프로젝트 작업 배열. 각 항목은 `{ id, skills, description }` |
| `self_confirmed`, `collection_consent`, `internal_match_consent` | 이 레코드의 본인 확인, 수집·이용 동의, 내부 매칭 동의에 대한 채널의 기록. 현재 안내문 버전과 명시적인 `true`가 있어야 동의를 확인함 |

## 리드 배치 연결

`previewCandidateImport(file, history)`는 `ready`, `needs_review`, `duplicates` 배열을 반환합니다. 각 레코드에 `source_ref`, 공통 API에 사용할 수 있는 `fields`, `issues`, 원본 행 번호가 있습니다. `validation`에서 스키마 오류와 프로필 보완 사항을, `self_confirmation`과 `consents`에서 본인 확인 및 동의 상태를 각각 읽을 수 있습니다. 가져오기에서 잘못된 형식의 필드는 공통 기본값으로 돌리고 보완 목록에 원인을 남깁니다.

미리보기는 입력 파일과 처리 이력을 읽습니다. 리드가 `ready` 레코드를 배치에 연결할 때 출처 참조와 동의 근거를 검증하고, 저장 성공 후 처리 이력을 갱신합니다. 직접 등록은 기존 공통 API의 최신 버전 확인과 내부 매칭 동의 흐름을 따릅니다.
