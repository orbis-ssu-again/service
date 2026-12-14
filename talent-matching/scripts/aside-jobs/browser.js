// This file runs inside the Aside REPL. The Node launcher passes only public board and job URLs.
const blockedPage = /access denied|too many requests|verify you are human|just a moment|요청이 차단|접근이 제한/i;
const closedPage = /(?:heading|title).*?(?:job (?:not found|no longer available)|page not found|공고가 마감|채용이 마감|마감된 공고|존재하지 않는 공고|404 not found)/i;

async function boardLinks(tab, task) {
  return tab.evaluate(({ detailHosts, pathPattern, queryId }) => {
    const detailPath = new RegExp(pathPattern);
    const seen = new Map();
    for (const link of document.body.querySelectorAll('a[href]')) {
      const url = new URL(link.href);
      if (!detailHosts.includes(url.hostname) || !detailPath.test(url.pathname)) continue;
      const id = queryId ? url.searchParams.get(queryId) : null;
      if (queryId && !id) continue;
      url.search = '';
      url.hash = '';
      if (id) url.searchParams.set(queryId, id);
      const label = link.innerText.trim() || link.getAttribute('aria-label') || '';
      const row = link.closest('li, tr, article');
      const title = label.split('\n')[0].trim();
      if (!seen.has(url.href) || title) seen.set(url.href, { url: url.href, title, label: row?.innerText || label });
    }
    return [...seen.values()];
  }, task);
}

async function postingContent(tab) {
  return tab.evaluate(() => {
    const body = document.body;
    const root = body.querySelector('.posting-page, .job__description, [data-testid="job-description"], main, article') || body;
    const ignored = 'nav,footer,form,script,style,template,[aria-hidden="true"]';
    const blocks = [];
    for (const node of root.querySelectorAll('h1,h2,h3,h4,h5,p,li,dt,dd,[role="heading"],strong,b')) {
      if (node.closest(ignored) || !node.getClientRects().length || getComputedStyle(node).visibility === 'hidden') continue;
      const value = node.innerText?.trim();
      if (!value) continue;
      const tag = node.tagName;
      const semanticHeading = /^H[1-5]$/.test(tag) || node.getAttribute('role') === 'heading';
      const parentIsBullet = node.parentElement?.closest('li');
      if (!semanticHeading && parentIsBullet) continue;
      if (tag === 'STRONG' || tag === 'B') {
        if (node.closest('h1,h2,h3,h4,h5') || value.length > 110) continue;
        if (node.parentElement?.innerText.trim() !== value) continue;
      }
      blocks.push({ heading: semanticHeading || tag === 'DT' || tag === 'STRONG' || tag === 'B', major: semanticHeading, value });
    }

    const schema = [];
    for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const value = JSON.parse(script.textContent);
        const nodes = Array.isArray(value) ? value : [value, ...(value?.['@graph'] ?? [])];
        schema.push(...nodes.filter(node => [node?.['@type'] ?? []].flat().includes('JobPosting')));
      } catch { /* Some unrelated JSON-LD on careers pages is malformed. */ }
    }
    const posting = schema[0];
    const locations = [posting?.jobLocation ?? []].flat().map(item => {
      const address = item?.address;
      return typeof address === 'string' ? address : [address?.addressLocality, address?.addressRegion,
        address?.addressCountry?.name ?? address?.addressCountry].filter(Boolean).join(', ');
    });
    const metadata = [...body.querySelectorAll('aside, .posting-categories, .posting-location, [data-testid="location"]')]
      .filter(node => node.getClientRects().length && !node.closest(ignored))
      .map(node => node.innerText).join('\n').slice(0, 5000);
    const workLocations = [];
    const bodyLines = body.innerText.split('\n').map(line => line.trim()).filter(Boolean);
    for (let index = 0; index < bodyLines.length; index++) {
      const line = bodyLines[index];
      if (/^(?:근무\s*(?:지|장소|지역)(?:\s*정보)?|Location|Work location)\s*[:：]?$/i.test(line)) {
        const value = bodyLines[index + 1];
        if (value && value.length < 180) workLocations.push(value);
      }
      const labeled = line.match(/^(?:근무\s*(?:지|장소|지역)|Location|Work location)\s*[:：]\s*(.+)$/i);
      if (labeled) workLocations.push(labeled[1]);
    }
    const text = (root.innerText || '').slice(0, 28000);
    const title = [...root.querySelectorAll('h1,h2')].find(node =>
      node.getClientRects().length && node.innerText.trim())?.innerText?.trim();
    const applyLink = [...body.querySelectorAll('a[href]')].find(link =>
      link.getClientRects().length && !link.closest(ignored)
      && /^(?:지원하기|지원서 작성|지금 지원|apply(?: for (?:this|the) job| now)?)$/i.test(link.innerText.trim()));
    const detailTitle = posting?.title || document.querySelector('meta[property="og:title"]')?.content || title || document.title;
    return {
      title: detailTitle || null, blocks, applyUrl: applyLink?.href ?? null,
      locations, workLocations, metadata, text, deadline: posting?.validThrough ?? null,
      salary: posting?.baseSalary ?? null, employment: posting?.employmentType ?? null,
      organization: posting?.hiringOrganization?.name ?? null,
      regionRequirements: [posting?.applicantLocationRequirements ?? []].flat().map(item => item?.name).filter(Boolean),
    };
  });
}

for (const task of orbisAsideTasks) {
  let tab;
  let result;
  try {
    tab = await openTab(task.url);
    const observed = await snapshot(tab, { interactive: true });
    const header = observed.tree.match(/^- title: .+/m)?.[0] ?? '';
    if (blockedPage.test(header) || /(?:retry after|429 too many requests|403 forbidden)/i.test(observed.tree)) {
      result = { status: 'blocked' };
    } else if (closedPage.test(observed.tree)) {
      result = { status: 'closed' };
    } else if (task.kind === 'board') {
      result = { status: 'board', links: await boardLinks(tab, task) };
    } else {
      const content = await postingContent(tab);
      const active = Boolean(content.applyUrl)
        || /(?:link|button|generic)\s+"(?:지원하기|지원서 작성|Apply\b|지금 지원)/i.test(observed.tree);
      result = { status: 'detail', content, active, finalUrl: tab.url() };
    }
  } catch (error) {
    result = { status: 'unavailable', error: String(error.message ?? error).slice(0, 180) };
  } finally {
    if (tab) await closeTab(tab);
  }
  console.log('ORBIS_ASIDE_RESULT ' + JSON.stringify({ key: task.key, ...result }));
  if (result.status === 'blocked') break;
}
