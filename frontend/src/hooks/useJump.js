import { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';

/**
 * Links from the Ctrl+K search open a page with ?q=…&open=… . This reads them once (also when already on
 * the page), hands them to `handle`, then removes them from the address so a reload does not repeat it.
 */
export default function useJump(keys, handle) {
  const [params, setParams] = useSearchParams();
  const sig = keys.map((k) => params.get(k) || '').join('|');
  useEffect(() => {
    if (!keys.some((k) => params.get(k))) return;
    const vals = Object.fromEntries(keys.map((k) => [k, params.get(k) || '']));
    handle(vals);
    const next = new URLSearchParams(params);
    keys.forEach((k) => next.delete(k));
    setParams(next, { replace: true });
  }, [sig]); // eslint-disable-line react-hooks/exhaustive-deps
}
