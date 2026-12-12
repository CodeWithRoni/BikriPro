/**
 * Page addresses. The VPS web app (shop.bikripro.bd) uses clean addresses — /pos, /r/<token>.
 * The desktop and phone apps and the static GitHub Pages copy have no server to answer every address,
 * so they keep the #/ form (file://, Capacitor). Old #/ links still open on the clean build (see main.jsx).
 */
export const CLEAN_URLS = import.meta.env.VITE_CLEAN_URLS === '1';

/** Full address of an app page, e.g. appUrl('customer-display'). */
export function appUrl(path, base) {
  const p = String(path).replace(/^\/+/, '');
  if (CLEAN_URLS) return `${(base || window.location.origin).replace(/#.*$/, '').replace(/\/+$/, '')}/${p}`;
  const b = (base || window.location.href.split('#')[0]).replace(/#.*$/, '');
  return `${b}#/${p}`;
}

/** The path the app is on now (without the #). */
export const currentPath = () => (CLEAN_URLS ? window.location.pathname : window.location.hash.replace(/^#/, '') || '/');

/** Hard jump to a page (outside React Router, e.g. after the session runs out). */
export function goTo(path) {
  const p = `/${String(path).replace(/^\/+/, '')}`;
  if (CLEAN_URLS) window.location.assign(p);
  else window.location.hash = `#${p}`;
}
