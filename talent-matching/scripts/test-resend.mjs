import { randomUUID } from 'node:crypto';
import { resendMailer } from '../src/core/outbox.js';

const key = process.env.ORBIS_RESEND_API_KEY;
const from = process.env.ORBIS_MAIL_FROM;
const origin = process.env.ORBIS_PILOT_ORIGIN;
if (!key || !from || !origin || new URL(origin).protocol !== 'https:') {
  throw new Error('HTTPS 파일럿 주소와 발신자, Resend API 키를 설정해주세요.');
}

const id = randomUUID();
const object = { id, email: 'delivered+orbis-pilot@resend.dev' };
const send = resendMailer({ key, from, origin: new URL(origin).origin });
const first = await send(object);
if (first !== 'accepted') throw new Error('Resend가 검수 메시지를 수락하지 않았습니다. 상태 ' + first);
const replay = await send(object);
if (replay !== 'accepted') throw new Error('Resend가 동일한 발송 식별자의 재호출을 수락하지 않았습니다. 상태 ' + replay);
console.log('Resend 테스트 주소 수락 · ORBIS 발송 식별자 ' + id);
