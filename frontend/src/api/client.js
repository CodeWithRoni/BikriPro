import axios from 'axios';

/**
 * Server address resolution (works for web, Electron and Capacitor):
 *  1. user-set address saved on this device (Login → Server settings)
 *  2. VITE_API_URL at build time
 *  3. same origin (when the backend also serves the web app) / Vite proxy in dev
 */
/** Apps built for the multi-shop VPS (build:shops): every shop lives at <shop>.<this domain>. */
export const SHOPS_DOMAIN = import.meta.env.VITE_SHOPS_DOMAIN || '';
const onShopSite = () => typeof window !== 'undefined' && SHOPS_DOMAIN && window.location.hostname.endsWith(`.${SHOPS_DOMAIN}`);
/** An app (desktop / phone) for the multi-shop server that has not been told its shop yet. */
export const needsShopAddress = () => {
  if (!SHOPS_DOMAIN || onShopSite()) return false;
  try { return !localStorage.getItem('bp_server_url'); } catch { return true; }
};

export function getServerUrl() {
  try {
    const saved = localStorage.getItem('bp_server_url');
    if (saved) return saved.replace(/\/+$/, '');
  } catch { /* ignore */ }
  if (onShopSite()) return ''; // the web app on the shop's own address
  const envUrl = import.meta.env.VITE_API_URL;
  if (envUrl) return envUrl.replace(/\/+$/, '');
  if (typeof window !== 'undefined' && /^https?:/.test(window.location.protocol)) return '';
  return 'http://localhost:5000';
}

export function setServerUrl(url) {
  if (url) localStorage.setItem('bp_server_url', url.trim().replace(/\/+$/, ''));
  else localStorage.removeItem('bp_server_url');
  api.defaults.baseURL = `${getServerUrl()}/api`;
}

/** Turn a stored path like /uploads/products/x.webp into a full URL. */
export const fileUrl = (p) => (!p ? null : /^https?:/.test(p) ? p : `${getServerUrl()}${p}`);

const api = axios.create({ baseURL: `${getServerUrl()}/api`, timeout: 30000 });

api.interceptors.request.use((cfg) => {
  const token = localStorage.getItem('bp_token');
  if (token) cfg.headers.Authorization = `Bearer ${token}`;
  const branch = localStorage.getItem('bp_branch'); // admin's branch switcher: an id or "all"
  if (branch && !cfg.headers['X-Branch-Id']) cfg.headers['X-Branch-Id'] = branch;
  return cfg;
});

let onUnauthorized = null;
export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn; };

api.interceptors.response.use(
  (res) => res,
  (err) => {
    // (the subscription check runs on every page, also before login — its 401 means nothing)
    if (err.response?.status === 401 && !/\/auth\/login|\/subscription/.test(err.config?.url || '')) onUnauthorized?.();
    // Multi-shop server: the shop is paused (unpaid subscription)
    if (err.response?.status === 403 && err.response?.data?.paused) window.dispatchEvent(new CustomEvent('bp:paused', { detail: err.response.data.message }));
    const message = err.response?.data?.message
      || (err.code === 'ERR_NETWORK' ? 'Cannot reach the BikriPro server. Check the server address / network.' : err.message);
    return Promise.reject(Object.assign(err, { message }));
  }
);

/** Branch the admin is looking at: an id, "all", or null (own / main branch). */
export const getBranch = () => localStorage.getItem('bp_branch');
export function setBranch(b) {
  if (b) localStorage.setItem('bp_branch', String(b));
  else localStorage.removeItem('bp_branch');
}

export default api;
