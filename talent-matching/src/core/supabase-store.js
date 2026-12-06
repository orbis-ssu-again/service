import { versionedTransactions } from './cloud-store.js';
import { ApiError } from './errors.js';

export function supabaseStorage(baseUrl, key, request = fetch) {
  const url = new URL(baseUrl);
  const local = url.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(url.hostname);
  if ((!local && url.protocol !== 'https:') || url.href !== url.origin + '/') {
    throw new Error('SUPABASE_URL에 프로젝트 기본 주소를 입력해주세요.');
  }
  const isSecret = /^sb_secret_[A-Za-z0-9_-]+$/.test(key ?? '');
  const isLegacy = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(key ?? '');
  if (!isSecret && !isLegacy) throw new Error('서버용 Supabase secret key 또는 service_role 키가 필요합니다.');
  const headers = { apikey: key, 'Content-Type': 'application/json', ...(isLegacy && { Authorization: 'Bearer ' + key }) };

  async function rpc(name, args = {}) {
    const response = await request(url.origin + '/rest/v1/rpc/' + name, {
      method: 'POST', headers, body: JSON.stringify(args), signal: AbortSignal.timeout(5000), redirect: 'error',
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new ApiError('STORE_UNAVAILABLE', 503, 'Supabase 연결 설정 또는 ORBIS 마이그레이션을 확인해주세요.');
    }
    return response.json();
  }

  return versionedTransactions({
    async load() {
      const snapshot = await rpc('orbis_read_state');
      if (typeof snapshot?.generation !== 'string' || !/^\d+$/.test(snapshot.generation)
        || !Object.hasOwn(snapshot, 'state')) throw new Error('지원하지 않는 ORBIS 저장소 형식입니다.');
      return snapshot;
    },
    async save(snapshot, generation) {
      const saved = await rpc('orbis_commit_state', { expected_generation: generation, snapshot });
      if (typeof saved !== 'boolean') throw new Error('지원하지 않는 ORBIS 저장 결과입니다.');
      return saved;
    },
  });
}
