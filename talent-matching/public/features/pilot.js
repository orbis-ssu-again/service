import { actions, el, heading, notice, panel, row } from '../ui.js';

const hex = value => Array.from(value, byte => byte.toString(16).padStart(2, '0')).join('');
const field = (label, attributes) => el('label', { class: 'form-field' }, label, el('input', attributes));

async function createCode() {
  const code = hex(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(code));
  return { code, credential_hash: hex(new Uint8Array(digest)) };
}

function manageAccount(account, { control, write, generate }) {
  const name = account.role === 'company' ? account.company_name + ' · ' + account.label : account.label;
  return row(
    el('strong', {}, name), el('span', { class: 'meta' }, account.active ? '접속 가능' : '접속 정지'),
    control('코드 재발급', () => generate('pilot.access', { account_id: account.id, action: 'rotate' })),
    account.active ? control('접속 정지', () => write('pilot.access', { account_id: account.id, action: 'disable' }), 'danger') : null,
  );
}

async function management(root, api) {
  const feedback = el('div');
  const issued = el('div');
  const accounts = el('div', { class: 'stack' });
  const generate = async (operation, args) => {
    const { code, credential_hash } = await createCode();
    await api.write(operation, { ...args, credential_hash });
    const output = field('개인 접속 코드', { type: 'text', value: code, readonly: true });
    issued.replaceChildren(panel(el('p', {}, '참가자 본인에게 파일럿 주소와 개인 접속 코드를 전달해주세요.'), output));
  };
  const refresh = async () => {
    const people = await api.read('pilot.accounts');
    accounts.replaceChildren(...people.map(account => manageAccount(account, { control, write: api.write, generate })));
    if (!people.length) accounts.append(el('p', { class: 'meta' }, '등록된 참가자가 없습니다.'));
  };
  const control = actions(root, feedback, refresh);
  const type = el('select', { name: 'role' }, el('option', { value: 'candidate' }, '구직자'),
    el('option', { value: 'company' }, '기업'));
  const company = field('기업명', { name: 'company', maxlength: 100 });
  company.hidden = true;
  type.addEventListener('change', () => { company.hidden = type.value !== 'company'; });
  const form = el('form', { class: 'stack', onsubmit: event => event.preventDefault() },
    el('label', { class: 'form-field' }, '참가자 유형', type),
    field('표시 이름', { name: 'name', required: true, maxlength: 80 }), company,
    field('확인된 이메일 주소', { name: 'email', type: 'email', required: true, maxlength: 160 }),
    control('개인 접속 코드 발급', async () => {
      if (!form.reportValidity()) throw new Error('참가자 정보를 확인해주세요.');
      await generate('pilot.createAccount', Object.fromEntries(new FormData(form)));
      form.reset();
      company.hidden = true;
    }, 'primary'));
  root.append(heading('참가자 관리', '참가자별 접속 코드를 발급하고, 필요할 때 재발급하거나 접근을 중지합니다.'),
    feedback, issued, panel(form), panel(el('h2', {}, '초대 참가자'), accounts));
  await refresh();
}

export async function mount(root, { api }) {
  if (api.actor.role === 'operator') return management(root, api);
  const feedback = el('div');
  const preferences = el('div');
  const refresh = async () => {
    const data = await api.read('pilot.preferences');
    preferences.replaceChildren(panel(
      el('h2', {}, '새 제안 이메일 알림'),
      el('p', {}, data.email + ' · ' + (data.opted_in ? '수신 동의' : '수신 미동의')),
      notice('알림에는 개인 프로필이나 공고 상세가 포함되지 않습니다. 받은 제안에서 상세를 확인할 수 있습니다.'),
      control(data.opted_in ? '알림 끄기' : '이메일 알림 받기',
        () => api.write('pilot.preferencesSet', { opted_in: !data.opted_in })),
    ));
  };
  const control = actions(root, feedback, refresh);
  root.append(heading('알림 설정', '제안은 로그인한 계정의 받은 제안에 표시됩니다.'), feedback, preferences);
  await refresh();
}
