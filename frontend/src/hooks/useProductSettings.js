import { useSelector } from 'react-redux';
import { shopType } from '../utils/shopPresets';

/**
 * How this shop describes its products (Product Setup → "How your products vary"):
 * the names of the two variation columns (Size / Colour for clothes, Size / Shade for cosmetics,
 * Model / Colour for phone accessories…) and whether expiry dates are tracked.
 */
export default function useProductSettings() {
  const s = useSelector((st) => st.settings.data) || {};
  const l1 = (s.variant_label_1 || 'Size').trim() || 'Size';
  const l2 = (s.variant_label_2 || 'Colour').trim() || 'Colour';
  const type = shopType(s.business_type);
  const on = (k, f) => (s[k] === '1' ? true : s[k] === '0' ? false : type ? !!type.feat?.[f] : true);
  const plural = (w) => (/s$/i.test(w) ? w : /[^aeiou]y$/i.test(w) ? `${w.slice(0, -1)}ies` : `${w}s`);
  return {
    l1, l2, l1s: plural(l1), l2s: plural(l2),
    trackExpiry: s.track_expiry === '1',
    expiryDays: Math.max(1, Number(s.expiry_alert_days) || 30),
    businessType: s.business_type || '',
    customFields: String(s.product_fields || '').split(',').map((x) => x.trim()).filter(Boolean),
    scale: s.scale_barcode === '1',
    type,
    /** Which parts of the product form this shop uses: the owner's switch, else the shop type's default, else on */
    feat: {
      variants: on('feat_variants', 'variants'),
      serial: on('feat_serial', 'serial'),
      expiry: s.track_expiry === '1',
      packs: on('feat_packs', 'packs'),
      weight: on('feat_weight', 'weight'),
    },
    medicine: !!type?.medicine,
  };
}
