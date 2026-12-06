import { useSelector } from 'react-redux';

/**
 * How this shop describes its products (Product Setup → "How your products vary"):
 * the names of the two variation columns (Size / Colour for clothes, Size / Shade for cosmetics,
 * Model / Colour for phone accessories…) and whether expiry dates are tracked.
 */
export default function useProductSettings() {
  const s = useSelector((st) => st.settings.data) || {};
  const l1 = (s.variant_label_1 || 'Size').trim() || 'Size';
  const l2 = (s.variant_label_2 || 'Colour').trim() || 'Colour';
  const plural = (w) => (/s$/i.test(w) ? w : /[^aeiou]y$/i.test(w) ? `${w.slice(0, -1)}ies` : `${w}s`);
  return {
    l1, l2, l1s: plural(l1), l2s: plural(l2),
    trackExpiry: s.track_expiry === '1',
    expiryDays: Math.max(1, Number(s.expiry_alert_days) || 30),
    businessType: s.business_type || '',
    customFields: String(s.product_fields || '').split(',').map((x) => x.trim()).filter(Boolean),
    scale: s.scale_barcode === '1',
  };
}
