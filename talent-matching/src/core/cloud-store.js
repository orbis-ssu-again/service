import { setTimeout as delay } from 'node:timers/promises';
import { ApiError } from './errors.js';

export function versionedTransactions({ load, save, wait = delay }) {
  return async function transact(initialize, operation) {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const snapshot = await load();
      if (!snapshot) continue;
      const initial = initialize(snapshot.state);
      let next;
      const result = await operation(initial, state => { next = state; });
      if (!next || await save(next, snapshot.generation)) return result;
      await wait(12 * (attempt + 1) + Math.floor(Math.random() * 25));
    }
    throw new ApiError('STORE_BUSY', 503, '다른 작업이 진행 중입니다. 잠시 뒤 다시 시도해주세요.');
  };
}

export function cloudStorage(bucket, request = fetch) {
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) throw new Error('파일럿 저장소 이름을 확인해주세요.');
  const object = 'pilot.json';
  const path = 'https://storage.googleapis.com/storage/v1/b/' + bucket + '/o/' + object;
  const upload = 'https://storage.googleapis.com/upload/storage/v1/b/' + bucket + '/o';
  let cached;
  let pending;
  const token = async () => {
    if (cached?.until > Date.now()) return cached.value;
    pending ??= (async () => {
      const response = await request('http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token', {
        headers: { 'Metadata-Flavor': 'Google' }, signal: AbortSignal.timeout(6000),
      });
      if (!response.ok) throw new Error('Cloud Run에서 저장소 자격을 확인하지 못했습니다.');
      const { access_token, expires_in } = await response.json();
      cached = { value: access_token, until: Date.now() + Math.max(0, expires_in - 60) * 1000 };
      return access_token;
    })().finally(() => { pending = undefined; });
    return pending;
  };
  const access = async (url, options = {}) => request(url, {
    ...options, headers: { ...options.headers, Authorization: 'Bearer ' + await token() },
    signal: AbortSignal.timeout(10000),
  });
  return versionedTransactions({
    async load() {
      const meta = await access(path + '?fields=generation');
      if (meta.status === 404) return { state: null, generation: '0' };
      if (!meta.ok) throw new Error('파일럿 저장소 메타데이터를 읽지 못했습니다.');
      const { generation } = await meta.json();
      const read = await access(path + '?alt=media&generation=' + encodeURIComponent(generation));
      if (read.status === 404 || read.status === 412) return null;
      if (!read.ok) throw new Error('파일럿 데이터를 읽지 못했습니다.');
      return { state: await read.json(), generation };
    },
    async save(state, generation) {
      const query = new URLSearchParams({ uploadType: 'media', name: object, ifGenerationMatch: generation });
      const response = await access(upload + '?' + query, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(state),
      });
      await response.body?.cancel();
      if (response.status === 412) return false;
      if (!response.ok) throw new Error('파일럿 데이터를 저장하지 못했습니다.');
      return true;
    },
  });
}
