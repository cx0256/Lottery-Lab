/* 主题：在首屏渲染前应用，避免闪白。跟随系统，可手动覆盖。 */
(() => {
  const key = 'happy8-theme';
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const stored = (() => { try { return localStorage.getItem(key); } catch { return null; } })();
  const apply = value => {
    const dark = value === 'dark';
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  };
  apply(stored || (media.matches ? 'dark' : 'light'));
  const onChange = event => { if (!window.Theme?.get || window.Theme.get() === 'auto') apply(event.matches ? 'dark' : 'light'); };
  if (media.addEventListener) media.addEventListener('change', onChange);
  else if (media.addListener) media.addListener(onChange);

  window.Theme = {
    get() { try { return localStorage.getItem(key) || 'auto'; } catch { return 'auto'; } },
    set(value) {
      try { if (value === 'auto') localStorage.removeItem(key); else localStorage.setItem(key, value); } catch {}
      apply(value === 'auto' ? (media.matches ? 'dark' : 'light') : value);
      document.dispatchEvent(new CustomEvent('themechange', { detail: { value } }));
    },
    apply
  };
})();
