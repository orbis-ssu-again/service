import { LABELS, NOTICE_VERSION } from './contract.js';

export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) {
    if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else if (value !== false && value !== null && value !== undefined) node.setAttribute(name, value === true ? '' : value);
  }
  for (const child of children.flat()) {
    if (child !== null && child !== undefined && child !== false) node.append(child);
  }
  return node;
}

export const row = (...children) => el('div', { class: 'row' }, children);
export const panel = (...children) => el('section', { class: 'panel stack' }, children);
export const pill = key => el('span', { class: 'pill ' + key }, LABELS[key] ?? key);
export const heading = (title, description) =>
  el('header', { class: 'heading' }, el('h1', {}, title), el('p', {}, description));
export const jsonDetail = (label, data) => el('details', {}, el('summary', {}, label),
  el('pre', {}, JSON.stringify(data, null, 2)));
export const notice = (message, error = false) =>
  el('p', { class: 'notice' + (error ? ' error' : ''), role: error ? 'alert' : 'status' }, message);

export function action(label, handler, style = '') {
  return el('button', { type: 'button', class: style, onclick: handler }, label);
}

export function alertFor(error) {
  const fields = error.details?.fields?.join(', ');
  return notice((error.code ? error.code + ' · ' : '') + error.message + (fields ? ' · ' + fields : ''), true);
}

export function actions(root, feedback, refresh) {
  let busy = false;
  return (label, fn, style) => action(label, async () => {
    if (busy) return;
    busy = true;
    for (const button of root.querySelectorAll('button')) button.disabled = true;
    feedback.replaceChildren();
    try {
      await fn();
      await refresh();
      if (feedback.isConnected) feedback.append(notice('처리되었습니다.'));
    } catch (error) {
      feedback.append(alertFor(error));
    } finally {
      busy = false;
      for (const button of root.querySelectorAll('button')) button.disabled = false;
    }
  }, style);
}

export function draftEditor({ draft, api, control, kind }) {
  const isCandidate = kind === 'candidate';
  const editorId = kind + '-fields';
  const editor = el('textarea', { id: editorId, spellcheck: 'false' });
  editor.value = JSON.stringify(draft.fields, null, 2);
  const version = { version: draft.version, ...(!isCandidate && { position_id: draft.id }) };
  const consent = (purpose, decision) => api.write('consent.record', {
    ...version, purpose, decision, notice_version: NOTICE_VERSION,
  });
  const protection = purpose => api.write('protection.withdraw', { ...version, purpose });
  return panel(
    row(el('h2', {}, isCandidate ? '프로필 기준본' : '채용요청 기준본'),
      pill(draft.confirmed_version === draft.version ? '확인 완료' : '초안'), el('span', { class: 'meta' }, '버전 ' + draft.version)),
    draft.confirmation_issues.length
      ? notice('보완할 필드 · ' + draft.confirmation_issues.join(', ')) : null,
    isCandidate
      ? row(pill(draft.collection_consent ? '수집·이용 동의' : '수집·이용 미동의'),
        pill(draft.handoff === 'received' ? '내부 매칭 인계 완료' : '내부 매칭 대기'))
      : row(pill(draft.company_name_consent ? '사명 공개 허용' : '사명 비공개')),
    el('label', { for: editorId }, '구조화 필드'),
    editor,
    row(
      control('초안 저장', () => api.write(kind + '.saveDraft', { ...version, fields: JSON.parse(editor.value) }), 'primary'),
      control('현재 버전 확인', () => api.write(kind + '.confirm', version)),
    ),
    isCandidate
      ? row(
        draft.collection_consent
          ? control('수집·이용 철회', () => protection('collection'), 'danger')
          : control('수집·이용 허용', () => consent('collection', 'granted')),
        draft.internal_match_consent
          ? control('내부 매칭 철회', () => protection('internal_match'), 'danger')
          : control('내부 매칭 허용', () => consent('internal_match', 'granted')),
      )
      : row(draft.company_name_consent
        ? control('사명 공개 철회', () => protection('company_name'), 'danger')
        : control('사명 공개 허용', () => consent('company_name', 'granted'))),
    row(
      control('정정 요청 접수', () => api.write('protection.request', { ...version, action: 'correction' })),
      control('삭제 요청 접수', () => api.write('protection.request', { ...version, action: 'deletion' })),
    ),
  );
}
