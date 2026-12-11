# ORBIS Cloudflare Workers·Supabase 연동

Cloudflare Workers가 HTTPS로 ORBIS 화면과 API를 제공합니다. 배포 담당자는 Cloudflare 계정을 사용하고, 참가자는 ORBIS에서 발급한 개인 접속 코드로 로그인합니다. Supabase에 세션, 프로필, 공고, 발송 대기열을 저장합니다. Supabase Cron이 5분마다 Worker를 호출하며, 기존 수집 60분과 매칭 15분 주기를 적용합니다. [Cloudflare 공개 주소](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/) · [Supabase Cron](https://supabase.com/docs/guides/cron)

```mermaid
flowchart LR
  P["참가자와 운영자"] -->|"HTTPS · ORBIS 접속 코드"| W["Cloudflare Worker 웹과 API"]
  W -->|"서버 키 · 버전 조건부 저장"| S["Supabase Postgres"]
  S -->|"Cron · 예약용 Bearer 키"| W
  W -->|"동의한 참가자 알림"| R["Resend"]
```

## 계정 준비

- Cloudflare에 로그인해 사용할 계정의 **Workers & Pages**를 엽니다. 첫 배포라면 사용할 `workers.dev` 하위 도메인을 설정합니다. 이 프로젝트의 Worker 이름은 `orbis-pilot`입니다. [workers.dev 설정](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/)
- Supabase에 로그인해 ORBIS 전용 프로젝트를 선택하거나 Free 프로젝트를 하나 만듭니다. 프로젝트 기본 URL, 서버용 secret key, SQL Editor 및 Vault 접근이 필요합니다. 프로젝트 주소는 공유할 수 있고 키는 서비스 설정과 로컬 배포 환경 파일에 보관합니다. [Supabase 키 유형](https://supabase.com/docs/guides/getting-started/api-keys)
- 이메일을 테스트할 때는 Resend의 검증된 발신 주소와 발송 키를 사용합니다. 앱 안의 초대와 받은 제안은 이메일 연결 전에 이용할 수 있습니다. [Resend 도메인 인증](https://resend.com/docs/dashboard/domains/introduction)

## 배포 순서

1. Supabase에서 [상태 SQL](../../supabase/migrations/20261207000100_orbis_state.sql)과 [예약 SQL](../../supabase/migrations/20261207000200_orbis_scheduler.sql)을 순서대로 실행합니다. 기존 ORBIS 프로젝트에 같은 마이그레이션을 적용한 경우 두 설정을 재사용합니다.
2. `wrangler.jsonc`가 있는 폴더에서 `npx wrangler@4.171.0 login`으로 Cloudflare 배포 권한을 연결합니다. GitHub 전체 저장소에서는 `talent-matching/` 폴더입니다. [.env.cloudflare.example](../../.env.cloudflare.example)을 `.env.cloudflare.local`로 복사해 값을 채웁니다. 운영자 코드와 예약용 키는 각각 `openssl rand -hex 32`로 생성합니다. [Wrangler 명령](https://developers.cloudflare.com/workers/wrangler/commands/workers/)

| 변수 | 값 |
| --- | --- |
| `ORBIS_PILOT_ORIGIN` | 참가자에게 제공할 HTTPS 기본 주소. 기본 구성의 예는 `https://orbis-pilot.my-team.workers.dev` |
| `SUPABASE_URL` | Supabase 프로젝트의 기본 주소 |
| `SUPABASE_SECRET_KEY` | 서버용 secret key. 기존 `SUPABASE_SERVICE_ROLE_KEY`도 지원 |
| `ORBIS_OPERATOR_KEY` | 운영자 로그인을 위한 64자리 소문자 16진수 |
| `ORBIS_SCHEDULER_SECRET` | 예약 호출만 허용하는 별도의 64자리 소문자 16진수 |
| `ORBIS_RESEND_API_KEY`, `ORBIS_MAIL_FROM` | 메일 알림을 사용하면 두 값 모두 설정 |
| `ORBIS_SUBSCRIPTIONS_ENABLED` | `1`이면 구직자가 `/subscribe`에서 초대 코드 없이 구독 상담을 신청할 수 있습니다. 접수를 중지하려면 `0`을 설정합니다. |

3. `npm run workers:check`로 Cloudflare 번들을 확인한 뒤 `npm run workers:deploy`로 배포합니다. Wrangler가 `.env.cloudflare.local`의 값을 Worker 비밀 설정에 등록합니다. 배포 결과의 HTTPS 주소와 `ORBIS_PILOT_ORIGIN`이 일치해야 합니다. [Wrangler 배포와 비밀 설정](https://developers.cloudflare.com/workers/wrangler/commands/workers/)
4. Supabase Vault에 `orbis_pilot_origin`과 `orbis_scheduler_secret`을 추가합니다. 값은 Worker의 HTTPS 기본 주소와 `ORBIS_SCHEDULER_SECRET`입니다. 다른 호스팅에서 이전하는 경우 Vault의 기존 값을 갱신합니다. [Supabase Vault](https://supabase.com/docs/guides/database/vault)

## 배포 확인

- `node --env-file=.env.cloudflare.local scripts/pilot-smoke.mjs`로 HTTPS 화면, 운영자 로그인·로그아웃, Supabase 조회, 참가자 API와 예약 API의 인증을 확인합니다.
- Supabase SQL Editor에서 `select orbis_private.run_scheduled_batch();`를 실행합니다. `net._http_response`에서 반환된 요청 ID의 HTTP 상태를 확인하고, ORBIS 대시보드에서 마지막 배치 시각을 확인합니다.
- 운영자가 합성 구직자·기업 계정을 초대하고 양쪽이 등록과 동의를 완료하면, 배치가 만든 제안이 각 계정에 표시됩니다.
- 발송 설정을 마친 경우 `node --env-file=.env.cloudflare.local scripts/resend-smoke.mjs`로 Resend 공식 테스트 주소 발송과 동일 메시지 ID 반환을 확인합니다. [Resend 테스트 이메일](https://resend.com/docs/dashboard/emails/send-test-emails)

Workers Free는 하루 10만 요청과 호출당 10ms CPU 시간을 제공합니다. 소규모 초대형 시범 운영에서 배치 CPU 시간을 확인합니다. Supabase Free는 저활동 프로젝트를 일시중지할 수 있습니다. [Workers 사용량](https://developers.cloudflare.com/workers/platform/pricing/) · [Supabase 일시중지](https://supabase.com/docs/guides/platform/free-project-pausing)

토스페이먼츠 결제 활성화와 국내 스타트업 공고 수집은 별도 가이드를 따릅니다. [월 구독과 공고 수집](월구독과_공고수집.md)
