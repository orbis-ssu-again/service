# ORBIS Vercel·Supabase 파일럿 연동

비상업적인 학습·평가 목적의 파일럿에서 Vercel Hobby와 Supabase Free를 사용할 수 있습니다. Vercel Hobby는 개인·비상업용이고, Supabase Free는 DB 500MB를 포함하며 저활동 프로젝트를 일시중지할 수 있습니다. 상업적 운영에는 상업 이용이 가능한 Vercel 플랜을 적용합니다. [Vercel Hobby 조건](https://vercel.com/docs/plans/hobby) · [Supabase 무료 플랜](https://supabase.com/pricing) · [Supabase 일시중지](https://supabase.com/docs/guides/platform/free-project-pausing)

```mermaid
flowchart LR
  A["초대 참가자와 운영자"] -->|"HTTPS"| B["Vercel 정적 화면 및 Node API"]
  B -->|"서버 키로 상태 RPC 호출"| C["Supabase Postgres"]
  C -->|"Cron · Vault의 예약 실행 키"| B
  B -->|"수신 동의 확인 후 로그인을 안내"| D["Resend"]
```

Supabase Cron이 5분마다 ORBIS를 호출합니다. 기존 정책에 따라 수집은 60분, 매칭은 15분이 되었을 때 실행하며, 발송 대기열도 같은 작업에서 소비합니다. 상태 갱신은 이전 버전이 일치할 때만 적용합니다. 따라서 여러 Vercel 인스턴스가 로그인, 등록 또는 배치를 동시에 처리해도 변경 사항을 덮어쓰지 않습니다. [Supabase Cron](https://supabase.com/docs/guides/cron) · [Vercel Cron 최소 간격](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing)

## 연결 순서

1. **Supabase 프로젝트**를 만들고 [상태 마이그레이션](../../supabase/migrations/20261207000100_orbis_state.sql), [예약 마이그레이션](../../supabase/migrations/20261207000200_orbis_scheduler.sql)을 순서대로 적용합니다. SQL Editor에서 파일을 각각 실행하거나 Supabase CLI에서 `supabase link` 후 `supabase db push`를 실행합니다. 프로젝트 URL과 서버용 secret key를 확인합니다. [CLI 마이그레이션](https://supabase.com/docs/guides/deployment/database-migrations) · [Supabase 키 유형](https://supabase.com/docs/guides/getting-started/api-keys)
2. **Vercel 프로젝트**를 ORBIS 전용으로 연결합니다. GitHub 전체 저장소를 연결할 때 프로젝트 루트는 `talent-matching`입니다. Hobby에서 조직 소유 저장소의 Git 자동 연결은 제한됩니다. 비상업적 검증은 `vercel.json`이 있는 ORBIS 폴더를 CLI로 독립 배포하고 프로젝트 루트를 현재 폴더로 선택합니다. 이 폴더에서 `npx vercel link`로 전용 프로젝트를 선택합니다. [Vercel Hobby Git 연결 제한](https://vercel.com/docs/limits) · [Vercel CLI](https://vercel.com/docs/cli/deploy)
3. **Vercel 운영 환경 변수**에 아래 값을 저장한 뒤 `npx vercel --prod`로 배포합니다. 템플릿은 [.env.vercel.example](../../.env.vercel.example)에 있습니다. 두 접속 키는 각각 `openssl rand -hex 32`로 생성합니다. 참가자에게는 운영 화면에서 별도로 발급한 코드를 전달합니다.

| 변수 | 설정값 |
| --- | --- |
| `ORBIS_PILOT_ORIGIN` | 참가자가 사용할 Vercel HTTPS 기본 주소 |
| `SUPABASE_URL` | Supabase 프로젝트 기본 주소 |
| `SUPABASE_SECRET_KEY` | 서버용 secret key. 기존 `SUPABASE_SERVICE_ROLE_KEY`도 사용 가능 |
| `ORBIS_OPERATOR_KEY` | 운영자 로그인용 64자리 소문자 16진수 |
| `ORBIS_SCHEDULER_SECRET` | 예약 호출 전용 64자리 소문자 16진수 |
| `ORBIS_RESEND_API_KEY`, `ORBIS_MAIL_FROM` | 서비스 이메일을 활성화할 때 둘 다 설정 |
| `ORBIS_SUBSCRIPTIONS_ENABLED` | 기본값 `0`. 상업적 운영이 가능한 플랜에서 구독 상담을 열 때 `1` |

4. **Supabase Vault**에 이름이 `orbis_pilot_origin`, `orbis_scheduler_secret`인 비밀 두 개를 추가합니다. 값은 Vercel의 HTTPS 주소와 동일한 예약 호출 키입니다. Supabase가 5분 주기로 인증된 요청을 보냅니다. 두 값이 준비될 때까지 예약 작업은 대기합니다. [Supabase Vault](https://supabase.com/docs/guides/database/vault)
5. **이메일**은 검증된 Resend 발신 주소로 연결합니다. 알림 수신에 동의한 참가자에게 새 제안이 생기면 로그인 링크를 보냅니다. 키를 설정하기 전에도 앱 안에서 제안을 받을 수 있습니다. [Resend 테스트 이메일](https://resend.com/docs/dashboard/emails/send-test-emails)

## 배포 후 확인

- `node --env-file=.env.vercel.local scripts/vercel-smoke.mjs`로 실제 HTTPS, 로그인 전 데이터 차단, 예약 호출 인증을 확인합니다. 로컬 환경 파일에 운영자 키가 있으면 로그인과 Supabase 계정 조회를 확인한 후 로그아웃합니다.
- 운영자로 로그인해 합성 참가자 코드를 발급합니다. 기업과 구직자 계정에서 각각 등록과 동의를 완료합니다. 매칭 결과 확인은 운영 대시보드에서 수집·매칭을 실행하거나 다음 예약 실행을 기다립니다.
- 첫 예약 연결은 Supabase SQL Editor에서 `select orbis_private.run_scheduled_batch();`를 실행해 확인할 수 있습니다. 반환된 ID로 `net._http_response`의 `status_code`를 확인하고, ORBIS 대시보드에서 마지막 배치 시각을 확인합니다.
- `node --env-file=.env.vercel.local scripts/resend-smoke.mjs`는 Resend 공식 테스트 주소로 보내고 동일 요청이 같은 메시지 ID를 반환하는지 검증합니다.

상태와 세션은 단일 비공개 Postgres 행에 저장합니다. 참가자 동의와 알림 이력을 일관되게 다루는 소규모 파일럿 구성입니다. 실제 운영 데이터가 늘면 참가자·포지션·제안·이메일 이력을 개별 테이블로 분리할 수 있습니다.
