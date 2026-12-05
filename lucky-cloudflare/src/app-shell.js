/* 应用外壳：导航（移动端标签栏 / 桌面侧栏）、主题切换、滚动阴影。
   在每个页面末尾、页面脚本之前引入。 */
(() => {
  const ICONS = {
    happy8: '<rect x="3.5" y="5.5" width="17" height="13" rx="3"/><path d="M12 5.5v13" stroke-dasharray="2 3"/><path d="M7 10h2.5M7 13.5h2.5M14.5 10H17M14.5 13.5H17"/>',
    football: '<circle cx="12" cy="12" r="8.6"/><path d="M12 7.9l3.7 2.7-1.4 4.3h-4.6L8.3 10.6z"/><path d="M12 3.4v2.1M20.4 9.5l-2 .7M18.2 18.6l-1.3-1.6M5.8 18.6l1.3-1.6M3.6 9.5l2 .7" opacity=".55"/>',
    ai: '<path d="M12 3.2l2.4 6.2 6.2 2.4-6.2 2.4L12 20.4l-2.4-6.2L3.4 11.8l6.2-2.4z"/><path d="M18.6 3.6l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z" opacity=".6"/>',
    records: '<path d="M6.8 3.6h7.4l4.2 4.2v12a1 1 0 0 1-1 1H6.8a1 1 0 0 1-1-1v-15.2a1 1 0 0 1 1-1z"/><path d="M14 3.8v4.2h4.2M9 12h6.2M9 15.5h4.2"/>',
    sun: '<circle cx="12" cy="12" r="4.2"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4"/>',
    moon: '<path d="M20 14.2A8.2 8.2 0 0 1 9.8 4a8.4 8.4 0 1 0 10.2 10.2z"/>',
    auto: '<rect x="3.4" y="4.6" width="17.2" height="11.8" rx="2.4"/><path d="M9 20h6M12 16.6V20"/>'
  };

  const NAV = [
    { tab: 'happy8', href: './', label: '快乐8', railLabel: '快乐8 选号', icon: 'happy8' },
    { tab: 'football', href: './football.html', label: '竞彩足球', railLabel: '竞彩足球', icon: 'football' },
    { tab: 'ai', href: './ai.html', label: 'AI 预测', railLabel: 'AI 预测', icon: 'ai' },
    { tab: 'records', href: './?view=records', label: '记录', railLabel: '记录与复盘', icon: 'records' }
  ];

  const svg = name => '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICONS[name] + '</svg>';
  const app = document.querySelector('.app');
  const current = app?.dataset.nav || 'happy8';
  const title = app?.dataset.title || '';

  /* 桌面侧栏 */
  const rail = document.createElement('aside');
  rail.className = 'rail';
  rail.setAttribute('aria-label', '主导航');
  rail.innerHTML =
    '<a class="rail__brand" href="./" aria-label="选号簿首页">' +
      '<span class="rail__mark" aria-hidden="true">8</span>' +
      '<span class="rail__name"><b>选号簿</b><small>Happy Eight</small></span>' +
    '</a>' +
    '<span class="rail__label">工作台</span>' +
    '<nav class="rail__nav">' +
      NAV.map(item =>
        '<a class="rail__link" href="' + item.href + '" data-tab="' + item.tab + '">' + svg(item.icon) + '<span>' + item.railLabel + '</span></a>'
      ).join('') +
    '</nav>' +
    '<div class="rail__spacer"></div>' +
    '<div class="rail__foot">' +
      '<button class="btn btn--quiet" type="button" data-theme-toggle>' +
        '<span data-theme-icon>' + svg('auto') + '</span><span data-theme-label>跟随系统</span>' +
      '</button>' +
      '<p class="rail__note">记录同步在云端，换设备登录即可查看。理性购彩，量力而行。</p>' +
    '</div>';
  document.body.insertBefore(rail, document.body.firstChild);

  /* 移动端标签栏 */
  const bar = document.createElement('nav');
  bar.className = 'tabbar';
  bar.setAttribute('aria-label', '主导航');
  bar.innerHTML = NAV.map(item =>
    '<a class="tab" href="' + item.href + '" data-tab="' + item.tab + '">' +
      '<span class="tab__icon">' + svg(item.icon) + '</span><span>' + item.label + '</span>' +
    '</a>'
  ).join('');
  document.body.append(bar);

  const setActive = tab => {
    for (const link of document.querySelectorAll('[data-tab]')) {
      const on = link.dataset.tab === tab;
      link.classList.toggle('is-active', on);
      if (on) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
  };
  setActive(current);

  /* 主题控件 */
  const THEME_LABELS = { auto: '跟随系统', light: '浅色模式', dark: '深色模式' };
  const syncTheme = () => {
    const value = window.Theme?.get() || 'auto';
    for (const icon of document.querySelectorAll('[data-theme-icon]')) icon.innerHTML = svg(value === 'light' ? 'sun' : value === 'dark' ? 'moon' : 'auto');
    for (const label of document.querySelectorAll('[data-theme-label]')) label.textContent = THEME_LABELS[value];
    for (const button of document.querySelectorAll('[data-theme-value]')) {
      button.setAttribute('aria-selected', String(button.dataset.themeValue === value));
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', document.documentElement.dataset.theme === 'dark' ? '#0b0d12' : '#f5f6fa');
  };
  const cycle = () => {
    const order = ['auto', 'light', 'dark'];
    const next = order[(order.indexOf(window.Theme?.get() || 'auto') + 1) % order.length];
    window.Theme?.set(next);
  };
  document.addEventListener('click', event => {
    const navLink = event.target.closest('a[data-tab]');
    if (navLink && typeof window.AppShell?.onNavigate === 'function') {
      if (window.AppShell.onNavigate(navLink.dataset.tab, navLink, event) === true) {
        event.preventDefault();
        return;
      }
    }
    const toggle = event.target.closest('[data-theme-toggle]');
    if (toggle) { cycle(); return; }
    const pick = event.target.closest('[data-theme-value]');
    if (pick) window.Theme?.set(pick.dataset.themeValue);
    const close = event.target.closest('[data-close]');
    if (close) { const dialog = document.getElementById(close.dataset.close); if (dialog?.open) dialog.close(); }
  });
  document.addEventListener('themechange', syncTheme);
  syncTheme();

  /* 顶栏滚动阴影 */
  const barTop = document.querySelector('.topbar');
  if (barTop) {
    const onScroll = () => barTop.classList.toggle('is-scrolled', window.scrollY > 4);
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
  }

  window.AppShell = { setActive, nav: NAV, current, title };
})();
