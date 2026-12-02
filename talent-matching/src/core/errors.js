export class ApiError extends Error {
  constructor(code, status, message, details) {
    super(message);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function requireThat(predicate, code, status, message, details) {
  if (!predicate) throw new ApiError(code, status, message, details);
}

export const validate = (predicate, message, details) =>
  requireThat(predicate, 'VALIDATION_REQUIRED', 422, message, details);
export const allow = (predicate, message = '허용되지 않은 작업입니다.') =>
  requireThat(predicate, 'ACTION_BLOCKED', 409, message);
export const authorized = (predicate, message = '이 역할의 작업이 아닙니다.') =>
  requireThat(predicate, 'FORBIDDEN', 403, message);
export const exists = predicate => requireThat(predicate, 'NOT_FOUND', 404, '대상을 찾을 수 없습니다.');
