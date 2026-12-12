import { appUrl } from './appUrl';
/**
 * Customer display: a second window (on a screen facing the customer) that mirrors the POS cart.
 * The POS posts the cart on a BroadcastChannel; the display page listens. Same browser/app only.
 */
const NAME = 'bp-customer-display';
const REQUEST = 'request-display-state';
let channel = null;
let latest = null;
const ch = () => {
  if (typeof BroadcastChannel === 'undefined') return null;
  if (!channel) {
    channel = new BroadcastChannel(NAME);
    channel.addEventListener('message', (event) => {
      if (event.data === REQUEST && latest) channel.postMessage(latest);
    });
  }
  return channel;
};

/** POS side: send what the customer should see. */
export function postToDisplay(state) {
  latest = state;
  try { ch()?.postMessage(state); } catch { /* the display is optional */ }
  // Retain cart fallback for a freshly opened display without persisting customer addresses.
  const { customerAddress: _address, ...snapshot } = state;
  try { localStorage.setItem('bp_display_state', JSON.stringify(snapshot)); } catch { /* ignore */ }
}

/** Display side: listen for updates. Returns an unsubscribe function. */
export function onDisplay(fn) {
  const c = ch();
  const h = (e) => { if (e.data && typeof e.data === 'object') fn(e.data); };
  c?.addEventListener('message', h);
  try { const last = JSON.parse(localStorage.getItem('bp_display_state')); if (last) fn(last); } catch { /* ignore */ }
  try { c?.postMessage(REQUEST); } catch { /* the stored cart remains available */ }
  return () => c?.removeEventListener('message', h);
}

/** Open the display window (from a click). */
export function openDisplay() {
  const url = appUrl('customer-display');
  window.open(url, 'bp-customer-display', 'popup,width=1024,height=700');
}
