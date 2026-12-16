# ORBIS 구글 로그인

구직자는 로그인 없이 공고를 검색하고 저장할 수 있다. Google로 로그인한 경우 출시 알림 양식에는 이메일을, 구독 신청 양식에는 이름과 이메일을 미리 채운다. 신청자가 직접 동의하고 제출하기 전에는 신청을 접수하지 않는다. 저장한 공고는 기존 브라우저 로컬 저장소에 남으며 계정에 업로드하지 않는다.

로그인한 구직자의 최근 추천과 무료 추천 잔여 횟수는 Google 계정 기준으로 조회한다. 다른 브라우저에서 같은 계정으로 로그인하면 같은 달의 추천 내역을 볼 수 있다. 비로그인 상태의 브라우저별 추천 이력은 계정과 합치지 않는다. 구독 권한은 로그인 계정과 승인된 결제 내역 및 유효 기간을 확인한 뒤 부여한다.

## Cloudflare Worker 설정

1. [Google 인증 플랫폼](https://console.cloud.google.com/auth/clients)에서 ORBIS 웹 애플리케이션 클라이언트를 사용한다. 승인된 JavaScript 원본은 `https://orbis-pilot.roode1017.workers.dev`로 설정한다. Google Identity Services 팝업에서 ID 토큰을 받아 검증한다. 별도 리디렉션 URI와 Google 클라이언트 보안 비밀번호를 사용하지 않는다.
2. Worker의 `ORBIS_GOOGLE_CLIENT_ID`에 공개 웹 클라이언트 ID를 설정한다. `ORBIS_MEMBER_SESSION_KEY`에는 별도로 생성한 256비트 무작위 키를 소문자 16진수 64자로 설정한다. 운영자 접속 코드, Supabase 키, 결제 키와 구분하고 저장소에 커밋하지 않는다. 이 키를 교체하면 기존 구글 로그인 세션이 모두 종료된다.
3. 두 설정과 서비스 주소가 유효할 때만 상단 메뉴에 로그인 링크가 나타난다. 설정 전에는 기존 참가자 접속 메뉴를 유지한다. 구글 로그인이 켜져도 초대 참가자는 `/pilot`에서 기존 코드로 접속한다.
4. 운영 전 실제 Google 계정으로 `/login`에서 로그인한 뒤 계정 표시, 구독 양식 자동 완성, 로그아웃을 확인한다. 초대 코드 없이 `/matches`와 운영 화면에 접근할 수 없어야 한다.

## 인증 범위

Google 스크립트는 로그인 페이지와 운영자 발송 도구에서 사용한다. 서버가 Google 공개 키로 서명, 발급자, 대상, 만료 시각, 이메일 확인 여부와 브라우저별 요청값을 검증한다. Google 식별자와 이름, 이메일은 암호화된 HttpOnly 쿠키에 최대 7일 보관한다. 일반 로그인은 Google ID 토큰을 저장하지 않으며 Gmail 권한을 요청하지 않는다. 운영자의 회사 계정 발송은 [공고 안내 운영](공고_안내_운영.md)을 따른다.

[Google 웹 로그인 설정](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid) · [ID 토큰 검증](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token)
