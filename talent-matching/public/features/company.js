// 팀원 2의 진입점. 기업 계정의 포지션만 공통 API에서 읽을 수 있다.
import { actions, draftEditor, el, heading, notice, panel, row } from '../ui.js';

export async function mount(root, { api }) {
  root.append(heading('기업 채용요청', '포지션별 필수 요건과 사명 공개 범위를 확인합니다.'));
  if (api.actor.role !== 'company') {
    root.append(notice('왼쪽에서 기업 합성 계정을 선택해주세요.'));
    return;
  }
  let selected;
  const feedback = el('div');
  const content = el('div', { class: 'stack' });
  root.append(feedback, content);
  const refresh = async () => {
    const positions = await api.read('position.list');
    selected ??= positions[0]?.id;
    const choose = el('select', { 'aria-label': '채용요청 선택' }, positions.map(item =>
      el('option', { value: item.id, selected: item.id === selected }, item.title || '제목이 없는 초안')));
    choose.addEventListener('change', async () => {
      selected = choose.value;
      try {
        await refresh();
      } catch (error) {
        feedback.replaceChildren(notice(error.message, true));
      }
    });
    const create = control('채용요청 추가', async () => {
      const draft = await api.write('position.create');
      selected = draft.id;
    }, 'primary');
    const components = [panel(row(choose, create))];
    if (selected) {
      const draft = await api.read('position.readDraft', { position_id: selected });
      components.push(draftEditor({ draft, api, control, kind: 'position' }));
    }
    content.replaceChildren(...components);
  };
  const control = actions(root, feedback, refresh);
  await refresh();
}
