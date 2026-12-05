/**
 * Cash drawer kick. Most drawers plug into the receipt printer and open on the ESC/POS
 * "pulse" command (ESC p 0 25 250).
 *  - Shop Setup → Receipt → Cash drawer "printer": the printer driver opens it (set "open drawer"
 *    in the printer's own settings) — BikriPro does nothing extra.
 *  - "serial": the printer / drawer is on a serial or USB-serial port; BikriPro sends the pulse itself
 *    through the browser's Web Serial (Chrome, Edge and the desktop app). Choose the port once.
 */
const KICK = new Uint8Array([0x1b, 0x70, 0x00, 0x19, 0xfa]);

export const serialSupported = () => typeof navigator !== 'undefined' && 'serial' in navigator;

/** Ask the user to pick the port (must run from a click). */
export async function chooseDrawerPort() {
  if (!serialSupported()) throw new Error('This browser cannot reach serial ports — use Chrome, Edge or the BikriPro desktop app');
  await navigator.serial.requestPort();
  return true;
}

/** Open the drawer through the chosen serial port. Resolves false when no port has been chosen. */
export async function kickDrawer() {
  if (!serialSupported()) return false;
  const [port] = await navigator.serial.getPorts();
  if (!port) return false;
  let opened = false;
  try {
    if (!port.writable) { await port.open({ baudRate: 9600 }); opened = true; }
    const w = port.writable.getWriter();
    try { await w.write(KICK); } finally { w.releaseLock(); }
    return true;
  } finally {
    if (opened) await port.close().catch(() => {});
  }
}
