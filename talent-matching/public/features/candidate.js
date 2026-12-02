// 팀원 1의 진입점. mount에 전달되는 API는 로그인한 구직자에게만 접근을 허용한다.
import { actions, draftEditor, el, heading, notice } from '../ui.js';

export async function mount(root, { api }) {
  root.append(heading('구직자 프로필', '경험과 희망 조건을 저장하고 내부 매칭 참여 여부를 선택합니다.'));
  if (api.actor.role !== 'candidate') {
    root.append(notice('왼쪽에서 구직자 합성 계정을 선택해주세요.'));
    return;
  }
  const feedback = el('div');
  const content = el('div');
  root.append(feedback, content);
  const refresh = async () => {
    const draft = await api.read('candidate.readDraft');
    content.replaceChildren(draftEditor({ draft, api, control, kind: 'candidate' }));
  };
  const control = actions(root, feedback, refresh);
  await refresh();
}
