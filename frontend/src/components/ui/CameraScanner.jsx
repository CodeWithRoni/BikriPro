import { useEffect, useRef, useState } from 'react';
import { Camera, X } from 'lucide-react';

const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'code_93', 'itf', 'codabar', 'qr_code'];
export const cameraScanSupported = () => typeof window !== 'undefined' && 'BarcodeDetector' in window && !!navigator.mediaDevices?.getUserMedia;

/**
 * Scan a barcode with the phone / laptop camera (the browser's own BarcodeDetector — Chrome on Android, Edge,
 * Chrome on Mac/Windows). Calls onCode once with the first code it reads.
 */
export default function CameraScanner({ open, onClose, onCode, title = 'Scan barcode' }) {
  const video = useRef(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    if (!open) return undefined;
    setErr('');
    if (!cameraScanSupported()) { setErr('This browser cannot read barcodes from the camera. Use Chrome on Android, or a barcode scanner.'); return undefined; }
    let stream; let stop = false; let timer;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
        if (stop) return;
        video.current.srcObject = stream;
        await video.current.play();
        const det = new window.BarcodeDetector({ formats: FORMATS });
        const tick = async () => {
          if (stop) return;
          try {
            const found = await det.detect(video.current);
            if (found[0]?.rawValue) {
              stop = true;
              navigator.vibrate?.(60);
              onCode(found[0].rawValue.trim());
              onClose();
              return;
            }
          } catch { /* frame not ready */ }
          timer = setTimeout(tick, 180);
        };
        tick();
      } catch (e) {
        setErr(e?.name === 'NotAllowedError' ? 'Camera permission was refused. Allow the camera for this site and try again.' : 'Could not start the camera.');
      }
    })();
    return () => { stop = true; clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!open) return null;
  return (
    <div className="bp-modal fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/80 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="w-full max-w-md overflow-hidden rounded-2xl bg-slate-900 text-white shadow-2xl">
        <div className="flex items-center justify-between px-4 py-3">
          <p className="flex items-center gap-2 text-sm font-semibold"><Camera className="h-4 w-4" /> {title}</p>
          <button type="button" className="rounded-lg p-1 hover:bg-white/10" onClick={onClose} aria-label="Close"><X className="h-5 w-5" /></button>
        </div>
        {err ? <p className="px-4 pb-6 text-sm text-rose-200">{err}</p> : (
          <div className="relative aspect-[4/3] bg-black">
            <video ref={video} className="h-full w-full object-cover" playsInline muted />
            <span className="pointer-events-none absolute inset-x-10 top-1/2 h-0.5 -translate-y-1/2 animate-pulse bg-rose-500 shadow-[0_0_12px_2px_rgba(244,63,94,.7)]" />
            <span className="pointer-events-none absolute inset-6 rounded-xl border-2 border-white/40" />
          </div>
        )}
        <p className="px-4 py-2.5 text-center text-xs text-slate-400">Hold the barcode inside the frame</p>
      </div>
    </div>
  );
}
