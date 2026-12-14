const koreanPlace = /\b(?:kr|kor|south korea|republic of korea|korea|seoul|pangyo|gyeonggi|incheon|busan|daejeon|seongnam|suwon|daegu|gwangju|jeju|ulsan|yongin|hwaseong|dongtan|pyeongtaek|cheonan|cheongju|chungju|gimhae|changwon|gumi|gimpo|icheon|jeonju|jeonbuk|jeonnam|gyeongbuk|gyeongnam|gangwon|sejong|pohang|gyeongju|wonju|yangsan|paju|ansan|goyang)\b|대한민국|한국|서울|판교|강남|강북|구로|잠실|여의도|마포|서초|명동|도곡|송파|성남|수원|인천|부산|대구|대전|광주|세종|울산|경기|경남|경북|충청|충북|충남|전북|전남|강원|제주|용인|화성|동탄|천안|청주|포항|김해|창원|평택|김포|이천|전주|파주|안산|고양/iu;
const nonKorean = /north\s+korea|koreatown|북한|조선민주주의인민공화국/iu;
const worldwide = /remote (?:work )?(?:from )?(?:anywhere|worldwide|globally)|work from anywhere(?: in the world)?|전 세계(?: 어디서나)?\s*(?:근무|원격)|전세계\s*원격/iu;
const talentPool = /talent\s*pool|general application|open application|expression of interest|인재\s*풀|인재\s*등록/iu;
const editorialSections = {
  duties: /주요\s*업무|담당\s*업무|업무\s*내용|직무\s*내용|직무\s*소개|주요\s*역할|어떤\s*업무|하게\s*될\s*업무|하면\s*하는\s*일|합류하면\s*(?:함께|하게)|어떤 일을|함께할\s*미션|responsibilit|what (?:you|the team)\s*(?:’ll|'ll|will) do|in this role|role overview|what you'll own|your impact|the role/iu,
  required: /(?:지원\s*)?자격\s*요건|필수\s*(?:요건|조건|사항|역량|기술)|필요\s*(?:요건|역량)|필요한가요|이런\s*분을\s*찾|지원\s*자격|이런\s*경험이\s*있|minimum qualifications|basic qualifications|what you (?:bring|need)|what you(?:'ll|’ll) need|what we (?:are looking for|look for|expect)|who you are|requirements|qualifications/iu,
  preferred: /우대\s*(?:(?:사항|요건|조건|역량)|해요)|있으면 더 좋아|있으면 좋아|(?:preferred|ideal) qualifications|preferred skills|nice to have|bonus points|preferred experience|plus if|desirable/iu,
  terms: /고용\s*형태|근무\s*(?:형태|조건|환경|시간|장소)|복리\s*후생|근무지|급여|연봉|보상|salary|compensation|work\s*location|employee benefits|benefits|working conditions/iu,
};
const headings = /조직\s*소개|회사를\s*소개|팀을\s*소개|채용\s*(?:절차|과정)|합류\s*(?:과정|여정)|모집\s*(?:절차|기간)|지원\s*(?:절차|방법)|제출\s*서류|참고\s*(?:사항|해주세요)|about\s+(?:us|the company)|hiring process|interview process|apply for this job|equal opportunity|privacy|how to apply/iu;
const experiencePattern = /경력\s*무관|신입\s*가능|신입\s*지원|\b\d{1,2}\s*(?:년\s*(?:이상|미만|이하)|\+?\s*(?:years?|yrs?)(?:\s+of\s+(?:professional\s+)?experience)?|년?\s*[~–-]\s*\d{1,2}\s*년)|경력\s*\d{1,2}\s*년|(?:at least|minimum)\s+\d{1,2}\s+(?:years?|yrs?)/iu;
const payPattern = /연봉|급여|월급|시급|보수\s*(?:수준|범위|협의)|보상\s*(?:범위|협의|수준)|기본급|salary|compensation|pay range|pay rate/iu;
const payTerms = /\bKRW\b|[₩$]\s*\d|\d[\d,]*\s*(?:만\s*)?원|협의|내규|별도\s*안내|negotiab|competitive|available on request|salary range|compensation range/iu;
const privatePay = /salary expectations|salary (?:history|details|information)|연봉\s*정보|희망\s*연봉|이력서|입사지원|제외 부탁드립니다|채용절차법|장비\s*예산/iu;

export function text(value) {
  return typeof value === 'string' ? value.replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trim() : '';
}

function redact(value) {
  return text(value)
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[연락처]')
    .replace(/(?<!\d)(?:\+82[\s.-]?|0)(?:1[016789]|2|[3-6]\d)[\s.-]\d{3,4}[\s.-]\d{4}(?!\d)/g, '[연락처]');
}

export function domestic(value) {
  return koreanPlace.test(text(value)) && !nonKorean.test(text(value));
}

export function isTalentPool(title) {
  return talentPool.test(text(title));
}

export function canonicalUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    url.hostname = ['boards.greenhouse.io', 'boards.anz.greenhouse.io', 'job-boards.anz.greenhouse.io'].includes(url.hostname)
      ? 'job-boards.greenhouse.io' : url.hostname;
    url.pathname = url.pathname.replace(/\/(?:apply|application)\/?$/i, '').replace(/\/+$/, '') || '/';
    for (const key of [...url.searchParams.keys()]) if (!['gh_jid', 'job_id', 'annoId'].includes(key)) url.searchParams.delete(key);
    if (url.hostname === 'job-boards.greenhouse.io' && /\/jobs\/\d+$/.test(url.pathname)) url.searchParams.delete('gh_jid');
    url.searchParams.sort();
    url.hash = '';
    return url.href;
  } catch { return null; }
}

function linesFrom(value) {
  return typeof value === 'string' ? value.split(/\n|[•●▪◦]/).map(redact).filter(Boolean) : [];
}

function distinct(values, limit = 24) {
  return [...new Set(values.map(value => redact(value).slice(0, 700)).filter(Boolean))].slice(0, limit);
}

export function salaryEvidence(lines) {
  return distinct(lines.filter(line => line.length <= 650 && !privatePay.test(line)
    && payPattern.test(line) && payTerms.test(line)), 8);
}

function roleSections(content) {
  const fields = { duties: [], required: [], preferred: [], terms: [] };
  let current;
  const entries = content.blocks.flatMap(block =>
    linesFrom(block.value).map((value, index) =>
      ({ value, heading: index === 0 && block.heading, major: index === 0 && block.major })));
  const preferredOrder = ['preferred', 'required', 'duties', 'terms'];
  for (const entry of entries.length ? entries : linesFrom(content.text).map(value => ({ value, heading: false }))) {
    const value = entry.value;
    const label = value.replace(/^[\s\[\]#*◆◇▶▷■□\d.:-]+/, '');
    const key = label.length < 100 && preferredOrder.find(field => editorialSections[field].test(label));
    if (key && (entry.heading || label.length < 54 || /[:：]$/.test(label))) {
      current = key;
      const detail = label.split(/[:：]/).slice(1).join(':').trim();
      if (detail) fields[current].push(detail);
    } else if ((entry.major && label.length < 80) || (label.length < 75 && headings.test(label))) {
      current = null;
    } else if (current) fields[current].push(value);
  }
  for (const key of Object.keys(fields)) fields[key] = distinct(fields[key]);
  return fields;
}

function earliestDeadline(value) {
  if (typeof value !== 'string') return null;
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const cutoff = Date.parse(dateOnly ? value + 'T23:59:59+09:00' : value);
  return Number.isFinite(cutoff) ? new Date(cutoff).toISOString() : null;
}

function compensation(value) {
  if (!value || typeof value !== 'object') return null;
  const range = value.value ?? value;
  const min = range.minValue ?? range.value;
  const max = range.maxValue ?? range.value;
  return typeof value.currency === 'string' && typeof min === 'number' && typeof max === 'number' && min <= max
    ? { currency: value.currency, min, max, period: text(range.unitText) || null } : null;
}

function fieldValue(content, pattern) {
  return linesFrom(content.metadata).find(line => pattern.test(line)) ?? null;
}

export function normalizeDetail(candidate, detail, time = Date.now()) {
  if (detail.status !== 'detail') return { status: detail.status, error: detail.error };
  const content = detail.content;
  const title = text(candidate.title || content.title);
  if (!title || /page not found|공고가 마감|존재하지 않는/i.test(title)) return { status: 'closed' };
  if (isTalentPool(title)) return { status: 'talent_pool' };
  const deadline = earliestDeadline(content.deadline || candidate.deadline);
  if (deadline && Date.parse(deadline) < time) return { status: 'closed' };
  if (!detail.active && (!candidate.postedByBoard || content.text.length < 180)) return { status: 'open_unverified' };
  const known = [
    ...content.locations.map(text), ...(content.workLocations ?? []).map(text), text(candidate.location),
    ...content.regionRequirements.map(text),
    fieldValue(content, /근무\s*(?:지|장소)|work location|location:/i),
    ...linesFrom(content.metadata).filter(line => domestic(line) && line.length < 240),
    ...linesFrom(content.text).filter(line => /(?:근무지|근무 장소|근무장소|based in|work location|location:)/i.test(line)
      && line.length < 230),
    text(candidate.listLabel),
  ].filter(Boolean);
  const location = known.find(domestic);
  const remote = known.find(value => worldwide.test(value))
    || linesFrom(content.text).find(value => value.length < 200 && worldwide.test(value)
      && /(?:role|position|job|based|근무 가능|근무 조건)/i.test(value));
  if (!location && !remote) return { status: 'location_unverified' };
  const fields = roleSections(content);
  const roleLines = [...fields.required, ...fields.preferred, ...linesFrom(content.metadata), ...linesFrom(content.text)];
  const experience = distinct([title, ...roleLines].filter(line => experiencePattern.test(line)), 12);
  const salary = compensation(content.salary) ?? candidate.salary ?? null;
  const displayLocation = text(candidate.location);
  return {
    status: 'saved',
    posting: {
      source: candidate.provider, source_id: candidate.sourceId, company: candidate.company,
      hiring_organization: text(content.organization) || candidate.company, title: redact(title).slice(0, 220),
      source_url: canonicalUrl(detail.finalUrl) || canonicalUrl(candidate.url),
      apply_url: candidate.applyUrl ?? (content.applyUrl?.startsWith('https://') ? content.applyUrl : null),
      status: 'open', location: domestic(displayLocation) ? displayLocation : location || '전 세계 원격',
      korea_evidence: (location || remote).slice(0, 250), employment_type: candidate.employment || content.employment
        || fieldValue(content, /고용\s*형태|employment type/i), workplace_type: candidate.workplace || null,
      posted_at: candidate.postedAt ?? null, deadline, checked_at: new Date(time).toISOString(),
      duties: fields.duties, qualifications: fields.required, preferred_qualifications: fields.preferred,
      experience, salary, salary_evidence: salaryEvidence([
        ...fields.terms, ...content.blocks.flatMap(block => linesFrom(block.value)), ...linesFrom(content.text),
      ]),
      working_conditions: fields.terms,
    },
  };
}
