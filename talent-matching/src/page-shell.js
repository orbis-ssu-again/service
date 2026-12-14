// Render public navigation with the document. A cookie hint only skips the
// anonymous fast path. All authenticated views still require auth.me.
export function pageShell(html, path, { pilot, subscriptions, hasSession }) {
  const guest = pilot && !hasSession;
  const view = path === '/jobs' || (guest && path === '/') ? 'jobs'
    : path === '/subscribe' ? 'subscribe' : guest ? 'signin' : 'private';
  const active = view === 'jobs' ? '/jobs' : view === 'subscribe' ? '/subscribe' : '/pilot';
  const links = guest ? [['/jobs', '채용 공고'], ...(subscriptions ? [['/subscribe', '구독 상담']] : []),
    ['/pilot', '참가자 접속']] : [];
  const nav = links.map(([href, label]) =>
    `<a href="${href}"${href === active ? ' aria-current="page"' : ''}>${label}</a>`).join('');
  const preload = view === 'jobs' ? ['jobs', 'openings', 'recommend', 'browse-order', 'icons'] : view === 'subscribe' ? ['subscribe', 'billing', 'recommend'] : [];
  return html.replace('<body>', `<body data-view="${view}" data-mode="${pilot ? 'pilot' : 'local_demo'}" data-guest="${guest}" data-subscriptions="${subscriptions}">`)
    .replace('</nav>', nav + '</nav>')
    .replace('</head>', preload.map(name => `<link rel="modulepreload" href="/features/${name}.js">`).join('') + '</head>');
}
