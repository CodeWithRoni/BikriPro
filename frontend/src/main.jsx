import React from 'react';
import ReactDOM from 'react-dom/client';
import { Provider } from 'react-redux';
import { HashRouter, BrowserRouter } from 'react-router-dom';
import { CLEAN_URLS, currentPath, goTo } from './utils/appUrl';
import { Toaster } from 'react-hot-toast';
import { store, loggedOut } from './store';
import { setUnauthorizedHandler } from './api/client';
import App from './App';
import { DialogHost } from './components/ui/Dialogs';
import './index.css';

// Release focused number fields on wheel so scrolling cannot step their value.
document.addEventListener('wheel', (event) => {
  const input = event.target;
  if (input instanceof HTMLInputElement && input.type === 'number' && input === document.activeElement) {
    input.blur();
  }
}, { capture: true, passive: true });

// While a popup or drawer is open (.bp-modal), the mouse wheel scrolls only what is under the pointer inside it —
// never the page behind. (Hiding the page's scrollbar instead would jump the page to the top.)
const canScroll = (el, dy) => {
  for (let n = el; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
    const o = getComputedStyle(n).overflowY;
    if ((o === 'auto' || o === 'scroll') && n.scrollHeight > n.clientHeight + 1) {
      if (dy < 0 ? n.scrollTop > 0 : n.scrollTop + n.clientHeight < n.scrollHeight - 1) return true;
      return false; // this box is already at its end: stop here instead of scrolling the page
    }
  }
  return false;
};
window.addEventListener('wheel', (e) => {
  if (e.ctrlKey || !document.querySelector('.bp-modal')) return;
  if (!canScroll(e.target, e.deltaY || e.deltaX)) e.preventDefault();
}, { passive: false });

// Expired/invalid token anywhere → back to login
setUnauthorizedHandler(() => {
  store.dispatch(loggedOut());
  // Pages open without a login (the customer's receipt, the customer display) never jump to the login
  if (!/^\/(login|r\/|customer-display)/.test(currentPath())) goTo('/login');
});

// Clean-address build: an old link like /#/r/<token> or /#/settings?tab=drive becomes /r/<token>, /settings?tab=drive
if (CLEAN_URLS && window.location.hash.startsWith('#/')) {
  window.history.replaceState(null, '', window.location.hash.slice(1));
}
const Router = CLEAN_URLS ? BrowserRouter : HashRouter;

// Clean addresses on the VPS web app; #/ addresses in Electron (file://), Capacitor and the static web copy.
ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <Provider store={store}>
      <Router>
        <App />
        <DialogHost />
        <Toaster position="top-center" toastOptions={{ className: '!rounded-xl !text-sm dark:!bg-slate-800 dark:!text-slate-100', duration: 3000 }} />
      </Router>
    </Provider>
  </React.StrictMode>
);
