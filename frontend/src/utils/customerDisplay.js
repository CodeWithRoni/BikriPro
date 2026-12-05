/**
 * Customer display: a second window (on a screen facing the customer) that mirrors the POS cart.
 * The POS posts the cart on a BroadcastChannel; the display page listens. Same browser/app only.
 */
const NAME = 'bp-customer-display';
let channel = null;
const ch = () => {
  if (typeof BroadcastChannel === 'undefined') return null;
  return (channel ||= new BroadcastChannel(NAME));
};

/** POS side: send what the customer should see. */
export function postToDisplay(state) {
  try { ch()?.postMessage(state); } catch { /* the display is optional */ }
  try { localStorage.setItem('bp_display_state', JSON.stringify(state)); } catch { /* ignore */ }
}

/** Display side: listen for updates. Returns an unsubscribe function. */
export function onDisplay(fn) {
  const c = ch();
  const h = (e) => fn(e.data);
  c?.addEventListener('message', h);
  try { const last = JSON.parse(localStorage.getItem('bp_display_state')); if (last) fn(last); } catch { /* ignore */ }
  return () => c?.removeEventListener('message', h);
}

/** Open the display window (from a click). */
export function openDisplay() {
  const url = `${window.location.href.split('#')[0]}#/customer-display`;
  window.open(url, 'bp-customer-display', 'popup,width=1024,height=700');
}
