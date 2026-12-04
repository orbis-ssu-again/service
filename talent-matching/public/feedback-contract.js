export const FEEDBACK_TYPES = {
  interested: '관심 있음',
  declined: '거절',
  no_reply: '미응답',
  delivery_failed: '전달 실패',
  interview_scheduled: '면접 예정',
  interview_held: '실제 면접',
  started_work: '실제 입사',
  hiring_stopped: '채용 중단',
  closed: '매칭 종료',
};

export const FEEDBACK_REASONS = {
  unknown: '사유 미확인',
  work_mode_mismatch: '근무 방식 불일치',
  compensation_mismatch: '보상 조건 불일치',
  start_date_mismatch: '입사 가능일 불일치',
  experience_mismatch: '경력 조건 불일치',
  skill_mismatch: '기술 조건 불일치',
  employment_mismatch: '고용 형태 불일치',
  region_mismatch: '근무 지역 불일치',
};

export const FEEDBACK_REPORTERS = { candidate: '구직자', company: '기업', operator: '운영자', system: '시스템' };
export const PARTICIPANT_RESPONSES = ['interested', 'declined'];
export const REPORT_ROLES = { backend: '백엔드', frontend: '프론트엔드', fullstack: '풀스택', app: '앱', data_ai: '데이터·AI', other: '기타' };
export const OBSERVATION_DAYS = [7, 14, 30];
