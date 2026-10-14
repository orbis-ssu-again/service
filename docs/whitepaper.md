# GIDAN 기술 백서 — 제품 아키텍처와 기술 구현

> A foundation for builders. **Built on GIWA.**

기준일: 2026-07-31 · 운영 조직: GIDAN Labs · 저장소: [`gidan-labs/web`](https://github.com/gidan-labs/web)

GIDAN은 잠재력 있는 대학생 개발자가 오픈소스 퀘스트를 수행하고 생활비 성격의
후원을 받을 수 있도록, 학생·기업·국가를 연결하는 블록체인 기반 단계별 후원
플랫폼입니다. 초기에는 GIWA 생태계에 필요한 오픈소스 기능을 검증 가능한 개발
퀘스트로 전환하는 데 집중합니다.

이 문서는 그 제품이 **어떻게 구현되어 있고, 무엇을 코드가 강제하는가**를
정리합니다. 모든 주장에는 저장소 안의 대응 코드 링크가 붙어 있습니다.

| 항목 | 값 |
| --- | --- |
| 네트워크 | GIWA Sepolia (chain id `91342` / `0x164ce`) |
| 에스크로 컨트랙트 | [`GidanMilestoneEscrowV1`](https://sepolia-explorer.giwa.io/address/0xe370F81D5EE57662F92D5487EDb0940Ee1ea1eef?tab=contract) — `0xe370F81D5EE57662F92D5487EDb0940Ee1ea1eef`, 소스 검증 완료 |
| 관리자 권한 | GIDAN Safe `0x2b0e54Acf1FcdA0353ad6f3116C55Cf0791b5EB1` (admin · arbiter · pauser) |
| 신원 레이어 | GIWA Dojang Verified Address (EAS 기반) |
| 애플리케이션 | Next.js App Router · Vercel · Supabase (Auth / Postgres / Storage) |
| 자산 | GIWA Sepolia 테스트 ETH (`msg.value` 네이티브 전용) |

---

## 1. 시스템 구성

```mermaid
flowchart TB
    dev["대학생 개발자"]
    sponsor["후원사"]
    gh["GitHub<br/>PR · 리뷰 · 테스트 증거"]
    ai["Gemini<br/>근거 정리 · 비구속"]

    app["Next.js App Router · Vercel<br/>app/ · services/api<br/>워크플로 조정 · 권한 경계"]

    subgraph off["Supabase — 비공개 경계"]
        pg["Postgres<br/>계정 · 자격 상태 · 퀘스트<br/>비공개 제안서 · RLS · 상태 트리거"]
        st["Storage<br/>재학 증빙 원본 · 증거 스냅샷"]
    end

    subgraph chain["GIWA Sepolia — 자금과 정산의 권위"]
        escrow["GidanMilestoneEscrowV1<br/>에스크로 · 마일스톤 · 정산"]
        dojang["DojangScroll<br/>신원확인 상태"]
        safe["Safe 멀티시그<br/>admin · arbiter · pauser"]
    end

    idx["services/indexer"]

    dev --> app
    sponsor --> app
    gh --> app
    ai --> app
    app --> pg
    app --> st
    app -->|"서명 요청"| escrow
    escrow -->|"isVerified()"| dojang
    safe -->|"resolveDispute"| escrow
    escrow -->|"confirmed 이벤트"| idx
    idx -->|"조회 모델 갱신"| pg
```

계층별 책임은 다음과 같이 고정되어 있습니다.

| 계층 | 권위를 갖는 대상 | 갖지 않는 것 |
| --- | --- | --- |
| GIWA 컨트랙트 | 자금 보관, 마일스톤 상태, 승인·분쟁·지급 이벤트, 신원확인 요건 | GitHub 활동, 대학생 자격, 작업 품질 |
| Supabase | 계정, 자격 상태, 퀘스트 상세, 비공개 제안서, 조회 모델 | 정산 상태 — confirmed 체인 이벤트 없이는 변경 거부 |
| Vercel 앱 | 워크플로 조정과 권한 경계 | 자금 이동 권한 |
| AI (Gemini) | 근거가 연결된 요약과 평가 | 선정·승인·지급·분쟁 판정 |

스마트 컨트랙트는 GitHub 활동이나 실제 작업을 직접 관찰할 수 없습니다. 그래서
승인은 후원사가 하고, 분쟁은 계약 당사자가 직접 개시합니다. AI는 그 어느 쪽도
실행할 수 없습니다.

---

## 2. 수직 흐름

MVP는 GIWA Sepolia에서 동작하는 하나의 수직 흐름입니다.

```text
지갑·Dojang 확인 → 대학생 자격·GitHub 평가 → 퀘스트 생성 → 후원금 예치
  → 제안·선정 → PR 증거 제출 → 승인 또는 분쟁 → 지급 → 탐색기 확인
```

1. 개발자가 로그인하고 지갑 소유를 증명한 뒤 비공개 프로필을 준비합니다.
2. GIDAN이 재학 중이거나 졸업 후 365일 이내임을 검토하고, GIWA Dojang이 개발자
   지갑의 신원확인 상태를 검증합니다.
3. 개발자가 GitHub를 연결하고 공개 저장소 스냅샷을 제출해 설명 가능한 평가를
   받은 뒤, 공개 개발자 목록 등재에 동의합니다. `up.id`는 지갑 주소와 함께
   표시합니다.
4. 후원사가 목록의 개발자에게 직접 제안을 준비하거나 공개 Open RFP를 준비합니다.
5. **후원금 전액이 에스크로에 확정된 뒤에만** 제안이 전달되거나 모집 글이
   공개됩니다.
6. Open RFP는 자격 검증을 통과한 개발자가 비공개 제안서를 내고 후원사가 한 명을
   선정합니다.
7. 선정된 개발자가 지정 지갑으로 수락합니다. **수락 시점에 Dojang 재검증이
   일어납니다.**
8. 개발자가 공개 저장소에서 작업하고 마일스톤 증거를 제출합니다.
9. 후원사는 승인, 수정 요청, 또는 의도적인 분쟁 제기 중 하나를 선택합니다.
10. 승인은 해당 금액을 청구 가능 상태로 만듭니다. 분쟁이 열린 마일스톤은 사람인
    GIDAN 중재자가 판정합니다.
11. Safe가 판정을 실행하고, 인덱서가 confirmed 이벤트만 Supabase에 반영합니다.
    Flashblocks는 중간 진행 표시에만 사용합니다.

---

## 3. 온체인 / 오프체인 경계

| GIWA 온체인 | Supabase 오프체인 |
| --- | --- |
| 퀘스트 식별자와 조건 버전 해시 | 사용자·후원사 계정 |
| 에스크로 금액과 마일스톤 상태 | 대학생 자격 상태와 접근 제한된 증빙 |
| 승인·분쟁·지급 이벤트 | 퀘스트 상세 요구사항과 비공개 제안서 |
| 필요한 최소한의 증거 해시 | GitHub PR·리뷰·테스트와 AI 분석 결과 |
| Dojang 신원확인 상태(수신자 주소·어테스터·만료·폐기 여부) | 알림, 운영 로그, 온체인 이벤트 조회용 데이터 |

**소스 코드, 개인정보, 재학·졸업 증빙 원본, 보안 취약점, 긴 계약 문서는 온체인에
저장하지 않습니다.** Dojang 어테스테이션 자체에도 신원 원문은 들어 있지
않습니다.

---

## 4. GIWA를 사용하는 이유

GIWA는 제품의 장식적인 요소가 아니라 아래 문제에 연결해 사용합니다.

| GIWA 기능 | 연결된 문제 | GIDAN에서의 사용 |
| --- | --- | --- |
| **Dojang Verified Address** | 신원 | 공개 목록 등재 시, 그리고 계약 수락 시 컨트랙트가 직접 재검증 |
| `up.id` | 계약 상대 확인 | 이름과 체크섬 주소를 **항상 병기**. 이름만 확인시키지 않음 |
| Flashblocks | 빠른 피드백 | 진행 표시 전용. `Submitted → Preconfirmed → Confirmed` |
| ETH 가스 · 자체 토큰 없음 | 후원사 진입 | 후원하기 위해 별도 코인을 매수할 필요가 없음 |
| Safe 멀티시그 | 관리자 키 보호 | admin · arbiter · pauser 세 역할을 Safe가 보유 |
| Explorer | 독립 검증 | 예치·승인·분쟁·지급을 사용자가 직접 확인 |

**결정적인 것은 Dojang 하나입니다.** 마일스톤 에스크로 자체는 어느 EVM 체인에서나
구현할 수 있고, 낮은 수수료와 짧은 블록 시간은 그 위에서 얻는 결과이지 체인 선택의
근거가 아닙니다. GIWA를 선택한 이유는 **프로토콜 레벨 KYC 어테스테이션을 가진 L2가
GIWA이기 때문**입니다.

Dojang 사실 관계:

| 항목 | 값 |
| --- | --- |
| 기반 | Ethereum Attestation Service (EAS) |
| 온체인 저장 | 수신자 주소, 어테스터, 만료, 폐기 여부 — **신원 원문 없음** |
| 공식 발급자 | UPBIT KOREA (추가 issuer 모집 중) |
| 조회 | **스마트 컨트랙트에서 직접 읽을 수 있음** |
| GIWA Sepolia DojangScroll | `0xd5077b67dcb56caC8b270C7788FC3E6ee03F17B9` |

Dojang은 **신원확인된 개인 지갑이라는 사실만** 증명합니다. 대학생 자격이나 작업
품질을 증명하지 않습니다. 대학생 자격은 GIDAN이 오프체인에서 별도로 검토하고,
증빙 원본은 Supabase의 비공개 경계에 둡니다.

> **표기 원칙.** GIWA Sepolia 데모에서 `TESTNET FAUCET` 어테스터를 사용한 결과는
> **"Dojang 테스트 검증"**으로 표기하며, UPBIT KOREA가 실명 KYC를 완료했다고
> 표현하지 않습니다. Flashblocks의 약 200ms 프리컨펌은 **확정이 아니며**, 정상
> 영수증과 기대 이벤트가 확인되어야 상태가 바뀝니다.

---

## 5. 컨트랙트가 강제하는 것

전체 소스: [`contracts/GidanMilestoneEscrowV1.sol`](../contracts/GidanMilestoneEscrowV1.sol)

### 5.1 미검증 지갑은 계약을 수락할 수 없다

서버가 확인하는 것이 아니라, 컨트랙트가 Dojang을 직접 읽어 강제합니다. verifier
주소와 attester ID는 **배포 후 변경 불가(`immutable`)**입니다.

```solidity
IDojangScroll public immutable dojangVerifier;
bytes32       public immutable dojangAttesterId;

function acceptAgreement(bytes32 agreementId) external nonReentrant {
    // ... 지정 개발자 본인 · Assigned 상태 · 수락 기한 확인

    bool verified;
    try dojangVerifier.isVerified(msg.sender, dojangAttesterId) returns (bool result) {
        verified = result;
    } catch {
        revert DojangVerifierUnavailable();       // 조회 실패도 통과시키지 않는다
    }
    if (!verified) {
        revert DojangVerificationRequired(msg.sender, dojangAttesterId);
    }

    agreement.state = AgreementState.Active;      // 검증을 통과해야만 상태가 전이된다
}
```

[`GidanMilestoneEscrowV1.sol#L449-L487`](../contracts/GidanMilestoneEscrowV1.sol#L449-L487)

결과: **GIDAN 운영진이 데이터베이스를 조작하더라도 미검증 지갑은 계약을 수락할 수
없습니다.** 그리고 그 대가로 우리는 신원 정보를 보관하지 않습니다 — 후원 기업은
상대가 실존 인물임을 온체인에서 확인하지만, 우리는 그 사람의 신원 정보를
모릅니다.

### 5.2 후원금 전액을 확보한 뒤에만 퀘스트가 공개된다

```solidity
for (uint8 i = 0; i < milestoneCount; ++i) {
    // 마일스톤별 금액·마감·검토기간·수용기준 해시를 검증한다
    expectedDeposit += input.amount;
}

if (msg.value != expectedDeposit) {
    revert DepositMismatch(expectedDeposit, msg.value);
}
```

[`GidanMilestoneEscrowV1.sol#L264-L345`](../contracts/GidanMilestoneEscrowV1.sol#L264-L345)

예치가 온체인에서 확정되기 전까지 Open RFP는 개발자에게 보이지 않고, 직접 제안도
전달되지 않습니다. 개발자가 보상 없이 일하게 될 가능성을 구조에서 제거한 것입니다.

### 5.3 어느 쪽이 침묵해도 후원금이 잠기지 않는다

에스크로 구조의 가장 큰 약점은 한쪽이 아무 행동도 하지 않을 때 자금이 영구히
잠기는 것입니다. 네 가지 침묵을 각각 다른 경로로 해소합니다.

| 누가 멈춰 있는가 | 상태 | 해소 경로 | 호출자 |
| --- | --- | --- | --- |
| 후원사가 제출에 반응하지 않음 | `Submitted` | `claimAfterReviewTimeout` — 마일스톤 **전액**이 개발자 청구권으로 | 개발자 |
| 후원사가 수정 요청을 반복하며 지연 | `RevisionRequested` | `openDispute` — 개발자도 분쟁을 개시할 수 있음 | 개발자 |
| 개발자가 마일스톤을 제출하지 않음 | `Pending` (마감 + 유예 경과) | `openDispute` | 후원사 |
| 선정된 개발자가 수락하지 않음 | `Assigned` (수락 기한 경과) | `expireAssignment` — **권한 체크 없음** | 누구나 |

```solidity
function claimAfterReviewTimeout(bytes32 agreementId, uint8 milestoneIndex) external {
    // ... 개발자 본인 · 현재 마일스톤 확인
    if (milestone.state != MilestoneState.Submitted) {
        revert InvalidMilestoneState(agreementId, milestoneIndex, milestone.state);
    }

    uint256 claimableAt = _reviewClaimableAt(milestone);   // submittedAt + reviewPeriod
    if (block.timestamp <= claimableAt) revert ReviewWindowActive(claimableAt);

    _settleMilestone(..., amount, 0, MilestoneState.Claimable);   // 전액 개발자에게
}
```

[`GidanMilestoneEscrowV1.sol#L582-L616`](../contracts/GidanMilestoneEscrowV1.sol#L582-L616)

후원사의 동의도, GIDAN의 개입도 필요하지 않습니다.

### 5.4 중재자는 금액을 만들거나 빼돌릴 수 없다

분쟁은 **양측 중 한 명이 직접 온체인에 신고한 경우에만** 시작됩니다. 중재자는
이미 열린 분쟁의 금액 분배만 결정할 수 있고, 그 합계는 마일스톤 금액과 정확히
일치해야 합니다.

```solidity
function resolveDispute(..., uint256 developerAmount, uint256 sponsorRefund, ...)
    external onlyRole(ARBITER_ROLE)
{
    if (milestone.state != MilestoneState.Disputed) revert InvalidMilestoneState(...);

    uint256 resolutionTotal = developerAmount + sponsorRefund;
    if (resolutionTotal != milestone.amount) {
        revert InvalidResolutionTotal(milestone.amount, resolutionTotal);
    }
    // 수취인은 agreement.developer 와 agreement.sponsor 둘뿐이다
}
```

[`GidanMilestoneEscrowV1.sol#L667-L706`](../contracts/GidanMilestoneEscrowV1.sol#L667-L706)

### 5.5 지급은 pull-payment이고, 개발자는 받는 데 가스가 필요 없다

승인은 자금을 옮기지 않고 `claimable` 잔액을 올립니다. 실제 출금은 별도
트랜잭션이며, 그 함수에는 **권한 체크가 없습니다.**

```solidity
/// @notice Anyone may sponsor gas, but funds always go to `account`.
function withdrawFor(address account) external nonReentrant {
    if (account == address(0)) revert ZeroAddress();

    uint256 amount = claimable[account];
    if (amount == 0) revert NothingToWithdraw(account);

    claimable[account] = 0;
    (bool success,) = payable(account).call{value: amount}("");
    if (!success) revert TransferFailed(account, amount);
}
```

[`GidanMilestoneEscrowV1.sol#L754-L768`](../contracts/GidanMilestoneEscrowV1.sol#L754-L768)

누구나 대신 호출할 수 있지만 자금은 언제나 `account`에게만 갑니다. 개발자가 직접
가스를 내는 트랜잭션은 사실상 `acceptAgreement` 한 건입니다.

---

## 6. 신뢰 경계 — 말이 아니라 코드로

GIDAN이 하는 주장은 "누구의 허락도 필요 없다"가 아니라 **"운영자인 우리조차 자금을
임의로 움직일 수 없다"**입니다. 후원 기업이 실제로 확인해야 하는 것도 그것입니다.

| 주장 | 코드 근거 |
| --- | --- |
| 미검증 지갑은 계약을 수락할 수 없다 | `acceptAgreement`가 immutable Dojang verifier를 직접 호출 |
| 중재자가 분쟁을 만들 수 없다 | `resolveDispute`는 당사자가 개시한 `Disputed` 상태에서만 호출 가능 |
| 중재자가 금액을 창출·삭감할 수 없다 | `developerAmount + sponsorRefund == milestone.amount` 강제 |
| 중재자가 자금을 빼돌릴 수 없다 | 수취인은 `developer` / `sponsor` 둘뿐. GIDAN 자신에게 보낼 수 없음 |
| 운영자가 기존 청구를 막을 수 없다 | `PAUSER_ROLE`은 **신규 계약만** 중단 |
| 관리자 인출 경로가 아예 없다 | sweep · rescue · selfdestruct · upgrade **함수 부재** |
| 개발자는 돈을 받는 데 가스가 필요 없다 | `withdrawFor(address)`에 권한 체크 없음 |
| AI는 결제에 관여할 수 없다 | AI에 승인·분쟁개시·해결 권한이 없음 |
| DB 조작으로 상태를 바꿀 수 없다 | confirmed `chain_events` 없이는 상태 변경을 거부하는 DB 트리거 |

관리자·중재자·일시중지 권한은 GIDAN Safe 멀티시그가 보유합니다.

---

## 7. 상태 머신과 파라미터 상한

계약 상태 7개와 마일스톤 상태 6개, 그리고 각 상태의 이탈 경로가 컨트랙트에
명시되어 있습니다.

```mermaid
stateDiagram-v2
    direction LR
    [*] --> FundedUnassigned: 전액 예치 (Open RFP)
    [*] --> Assigned: 전액 예치 (직접 제안)
    FundedUnassigned --> Assigned: 개발자 선정
    Assigned --> FundedUnassigned: 거절 · 수락 기한 경과
    Assigned --> Active: 수락 — Dojang 검증 통과
    Active --> Completed: 마지막 마일스톤 정산
    FundedUnassigned --> Refundable: 선정 기한 경과
    Assigned --> Refundable: 선정 기한 경과
    Refundable --> Refunded: 후원사 환불 청구
```

```mermaid
stateDiagram-v2
    direction LR
    [*] --> Pending
    Pending --> Submitted: 증거 제출
    Submitted --> Claimable: 후원사 승인 · 검토 기한 경과 청구
    Submitted --> RevisionRequested: 수정 요청
    RevisionRequested --> Submitted: 재제출
    Pending --> Disputed: 마감+유예 경과 (후원사)
    Submitted --> Disputed: 당사자 개시
    RevisionRequested --> Disputed: 당사자 개시
    Disputed --> Resolved: 중재자 정산
```

| 파라미터 | 값 | 강제 위치 |
| --- | --- | --- |
| 마일스톤 개수 | 1 ~ 5 (`MAX_MILESTONES`) | 컨트랙트 |
| 검토 기간 | 1 ~ 30일 | 컨트랙트(`MAX_REVIEW_PERIOD`) + `app/api/agreements` |
| 유예 기간 | 0 ~ 30일 | 컨트랙트(`MAX_GRACE_PERIOD`) + `app/api/agreements` |
| 계약 총 기간 | 최대 365일 (`MAX_AGREEMENT_DURATION`) | 컨트랙트 |
| 선정 기간 | 최대 90일 (`MAX_SELECTION_PERIOD`) | 컨트랙트 |

동일한 상한을 컨트랙트와 애플리케이션 양쪽에서 강제합니다.

---

## 8. 저장소 구조

```text
app/                      Next.js App Router 웹과 API
lib/supabase/             브라우저·서버·관리자 Supabase 클라이언트
supabase/migrations/      PostgreSQL 스키마와 RLS 정책
services/
  api/                    제품 워크플로와 권한 경계
  evaluation-worker/      GitHub 수집과 AI 평가 작업
  dispute-insight-worker/ 관리자가 준비한 마스킹 증거만 처리 (원본 미접근, 판정 불가)
  indexer/                GIWA 컨트랙트 이벤트 조회 모델
packages/
  domain/                 퀘스트, 자격, 마일스톤과 지급 규칙
  database/               데이터 접근 계층
  github/                 GitHub 연동
  evaluation/             기여 품질 평가
  blockchain/             GIWA, Dojang, up.id, Flashblocks와 정산 어댑터
contracts/                Dojang을 직접 확인하는 단일 에스크로·마일스톤 컨트랙트
infrastructure/           배포·운영 설정
```

첫 릴리스는 하나의 저장소와 하나의 제품으로 유지하되, 위 경계를 지켜 조기
마이크로서비스 분할을 피합니다.

---

## 9. AI의 위치와 한계

AI는 커밋 수를 점수화하는 심판이 아니라, 사람이 빠르게 검토하도록 돕는 증거
정리기입니다. 보는 대상은 다음과 같습니다.

- 요구사항과 변경 코드의 연결
- 테스트 추가 및 통과 여부
- 코드 리뷰 지적과 반영 과정
- 문서화와 재현 가능한 실행 방법
- 의미 없는 커밋 분할, 복사 코드와 라이선스 위험 신호

모든 분석에는 근거 링크와 설명이 붙고, **최종 선정·승인·지급·분쟁 결정은 권한을
가진 사람이 수행합니다.** 분쟁 보조 워커는 관리자가 준비한 마스킹 증거만 처리하며
원본 파일에 접근하지 않고 판정도 내리지 않습니다.

---

## 10. 오픈소스와 권리 정책

결과물이 후원사에게만 남지 않고 오픈소스로 축적되도록 권리 기본값을 정해 두었습니다.

- 기본값은 **개발자가 저작권을 보유**하고, 해당 저장소의 오픈소스 라이선스로
  결과물을 제공하는 방식입니다.
- 후원사는 같은 라이선스 아래 결과물을 사용·수정·배포할 수 있습니다.
- 저장소에는 **개발 시작 전에 SPDX 식별자를 포함한 라이선스를 명시**해야 합니다.
  공개 저장소라는 사실만으로 오픈소스로 간주하지 않습니다.
- 기존 코드, 제3자 의존성, 공동저작물과 생성형 AI 사용 여부를 제안·검토 단계에서
  기록합니다.
- 독점적 권리가 필요한 과제는 별도 계약과 권리 검토가 필요하며 MVP에서는 받지
  않습니다.

---

## 11. MVP에서 의도적으로 좁힌 범위

컨트랙트를 읽으면 기획 문서와 다른 지점이 보입니다. 미구현이 아니라 범위 결정이며,
자금·신원·정산 권한에 해당하는 부분은 완화하지 않았습니다.

| 원래 기획 | 실제 구현 | 좁힌 이유 |
| --- | --- | --- |
| 조건 충족 시 후원금 자동 지급 | 승인은 `claimable` 잔액만 증가. 수령은 별도 출금 트랜잭션 | pull-payment. 대신 제3자가 가스를 대신 낼 수 있음 |
| 분쟁 시 해당 마일스톤만 동결 | `currentMilestone`이 전진하지 않아 계약 전체가 멈춤 | 마일스톤 병렬 진행을 구현하지 않고 순차로 단순화 |
| 스테이블코인 후원 | `msg.value` 네이티브 ETH 전용 | 메인넷 스테이블코인 지원은 별도의 제품·보안 결정 |
| 국가·기업이 후원사 | 후원사 지갑에는 Dojang을 요구하지 않음 | 기관 권한과 지갑 통제는 오프체인 검증. 개인 신원 요건을 법인에 그대로 적용하지 않음 |
| 대학생 자격 검증 | 컨트랙트는 대학생 자격을 알지 못하며 Dojang만 검사 | 자격은 오프체인 검토, 증빙 원본은 비공개 경계 |
| 토큰 · DAO · NFT | 범위 밖 | 실제 PR·리뷰·승인·지급 경험에 집중 |

**MVP에 없는 것을 함께 밝힙니다.** 알림 기능이 없어 상태 변화는 온체인 이벤트와
화면 새로고침으로 확인하며, 화면 자동 갱신이 없어 인덱서 반영까지 최대 1분이
걸립니다.

---

## 12. 현재 상태

| 항목 | 값 |
| --- | --- |
| 에스크로 컨트랙트 | GIWA Sepolia에 배포·등록·소스 검증 완료 |
| Supabase migration | 29개 전부 적용 |
| 애플리케이션 | production 배포 및 동작 확인 |
| GIDAN Safe | admin · arbiter · pauser 보유. **현재 1-of-1** |
| 사용자 흐름 | **아직 실행된 적 없음.** 계약 0건, 지갑 0건, 체인 이벤트 0건 |

배선은 검증되었고 제품 흐름은 아직 미검증입니다. 남은 것은 **GIWA Sepolia
E2E 시연 실행**, **독립 컨트랙트 감사**, 그리고 **첫 후원 기업**입니다. 실제 자금을
다루기 전에 감사를 받는 것을 전제로 합니다.

---

## 13. 검증 링크

이 문서의 주장은 아래에서 직접 확인할 수 있습니다.

| 대상 | 링크 |
| --- | --- |
| 저장소 | https://github.com/gidan-labs/web |
| 에스크로 컨트랙트 소스 | [`contracts/GidanMilestoneEscrowV1.sol`](../contracts/GidanMilestoneEscrowV1.sol) |
| 배포·검증된 컨트랙트 | https://sepolia-explorer.giwa.io/address/0xe370F81D5EE57662F92D5487EDb0940Ee1ea1eef?tab=contract |
| GIDAN Safe | https://sepolia-explorer.giwa.io/address/0x2b0e54Acf1FcdA0353ad6f3116C55Cf0791b5EB1 |
| Dojang 조회 컨트랙트 | https://sepolia-explorer.giwa.io/address/0xd5077b67dcb56caC8b270C7788FC3E6ee03F17B9 |
| 제품 개요와 원칙 | [`README.md`](../README.md) |
| 데이터베이스 스키마와 RLS | [`supabase/migrations/`](../supabase/migrations) |
