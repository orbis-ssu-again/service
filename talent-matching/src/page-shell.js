// Render public navigation with the document. A cookie hint only skips the
// anonymous fast path. All authenticated views still require auth.me.
export function pageShell(html, path, { pilot, subscriptions, hasSession, google = false, member = false }) {
  const guest = pilot ? !hasSession : ['/', '/jobs','/subscribe','/recommend'].includes(path);
  const view = guest && path === '/' ? 'home' : path === '/recommend' ? 'recommend' : path === '/jobs' ? 'jobs'
    : path === '/subscribe' ? 'subscribe' : guest ? 'signin' : 'private';
  const account = !pilot ? ['/dashboard','데모'] : google ? ['/login', member ? '내 계정' : '로그인'] : ['/pilot', '참가자 접속'];
  const active = view === 'signin' ? account[0] : path;
  const links = guest ? [['/', '서비스 소개'], ['/jobs', '채용 공고'], ['/recommend', '맞춤 추천'], ...(subscriptions ? [['/subscribe', '구독']] : []),
    account] : [];
  const nav = links.map(([href, label]) =>
    `<a href="${href}"${href === active ? ' aria-current="page"' : ''}>${label}</a>`).join('');
  const preload = view === 'jobs' ? ['jobs', 'recommend', 'browse-order', 'icons'] : view === 'home' ? ['home'] : view === 'recommend' ? ['match-page','signals'] : view === 'subscribe' ? ['subscribe', 'billing', 'recommend'] : [];
  return html.replace('<body>', `<body data-view="${view}" data-mode="${pilot ? 'pilot' : 'local_demo'}" data-guest="${guest}" data-google="${google}" data-member="${member}" data-subscriptions="${subscriptions}">`)
    .replace('</nav>', nav + '</nav>')
    .replace('</head>', (view==='home'?'<link rel="preload" as="image" href="/eclipse.jpg">':'') + preload.map(name => `<link rel="modulepreload" href="/features/${name}.js">`).join('') + '</head>');
}
