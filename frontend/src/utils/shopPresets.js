/** The switchable parts of the product form (Shop Setup → Shop profile). Each shop type has its own default. */
export const FEATURES = [
  { key: 'variants', setting: 'feat_variants', title: 'Sizes / variations', hint: 'One product in several sizes, colours, shades or models — each with its own stock and barcode' },
  { key: 'serial', setting: 'feat_serial', title: 'Serial / IMEI & warranty', hint: 'A number for every piece — phones, electronics, warranty items' },
  { key: 'expiry', setting: 'track_expiry', title: 'Expiry date & batch', hint: 'Each lot keeps its batch and expiry; the POS sells the earliest expiry first' },
  { key: 'packs', setting: 'feat_packs', title: 'Packs (1 Box = 12 pcs)', hint: 'Sell a whole box / carton / strip-box by scanning its own barcode' },
  { key: 'weight', setting: 'feat_weight', title: 'Sold by weight (kg / g / litre)', hint: 'Decimals at the POS (1.25 kg) and weighing-scale labels' },
];
/** Medicine details a pharmacy's product form asks for (kept with the product's extra details) */
export const MEDICINE_FIELDS = ['Generic name', 'Strength', 'Dosage form', 'Company', 'Rack no', 'Prescription'];
export const DOSAGE_FORMS = ['Tablet', 'Capsule', 'Syrup', 'Suspension', 'Injection', 'Cream / Ointment', 'Drops', 'Inhaler', 'Powder', 'Saline', 'Other'];

/**
 * Optional starter lists per kind of shop (Product Setup → Quick start). Nothing is added unless the owner
 * presses the button — a new shop starts empty. Lists already present are skipped.
 */
export const SHOP_TYPES = [
  {
    id: 'clothing', label: 'Clothing & fashion', labels: ['Size', 'Colour'], expiry: false, icon: 'shirt', blurb: 'Shirts, pants, saree, panjabi, kids wear',
    feat: { variants: true, serial: false, expiry: false, packs: false, weight: false }, fields: ['Fabric', 'Fit'],
    units: [['Piece', 'pcs'], ['Set', 'set'], ['Pair', 'pair'], ['Gauge / Yard', 'yd'], ['Meter', 'm']],
    sizes: ['XS', 'S', 'M', 'L', 'XL', 'XXL', '3XL', 'Free Size'],
    colors: [['Black', '#111827'], ['White', '#ffffff'], ['Navy', '#1e3a8a'], ['Red', '#dc2626'], ['Maroon', '#7f1d1d'], ['Blue', '#2563eb'], ['Sky Blue', '#38bdf8'], ['Green', '#16a34a'], ['Grey', '#6b7280'], ['Beige', '#e7d8b8'], ['Pink', '#ec4899'], ['Yellow', '#facc15']],
    sets: [['Shirt / T-Shirt sizes', 'S, M, L, XL, XXL'], ['Pant waist', '28, 30, 32, 34, 36, 38'], ['Panjabi sizes', '38, 40, 42, 44, 46'], ['Kids age', '1-2Y, 3-4Y, 5-6Y, 7-8Y, 9-10Y']],
    categories: ['Shirt', 'T-Shirt', 'Panjabi', 'Pant', 'Jeans', 'Saree', 'Three-Piece', 'Kurti', 'Kids Wear', 'Accessories'],
  },
  {
    id: 'cosmetics', label: 'Cosmetics & beauty', labels: ['Size', 'Shade'], expiry: true, icon: 'sparkles', blurb: 'Skin care, make-up, perfume, hair care',
    feat: { variants: true, serial: false, expiry: true, packs: true, weight: false }, fields: ['Origin', 'Skin type'],
    units: [['Piece', 'pcs'], ['Bottle', 'btl'], ['Tube', 'tube'], ['Box', 'box'], ['Set', 'set']],
    sizes: ['15 ml', '30 ml', '50 ml', '100 ml', '200 ml', '15 g', '50 g', '100 g'],
    colors: [['Fair', '#f3d9c4'], ['Light', '#e8c4a2'], ['Medium', '#c99a6e'], ['Tan', '#a8774d'], ['Deep', '#6e4428'], ['Nude', '#d9a891'], ['Red', '#c0182b'], ['Pink', '#e7739a'], ['Coral', '#f27a5e'], ['Berry', '#8c2d55']],
    sets: [['Bottle sizes', '30 ml, 50 ml, 100 ml'], ['Foundation shades', 'Fair, Light, Medium, Tan, Deep']],
    categories: ['Skin care', 'Make-up', 'Hair care', 'Fragrance', 'Body care', 'Nail', 'Men’s grooming', 'Baby care'],
  },
  {
    id: 'shoes', label: 'Shoes & bags', labels: ['Size', 'Colour'], expiry: false, icon: 'footprints', blurb: 'Shoes, sandals, bags, wallets, belts',
    feat: { variants: true, serial: false, expiry: false, packs: false, weight: false }, fields: ['Material'],
    units: [['Pair', 'pair'], ['Piece', 'pcs']],
    sizes: ['36', '37', '38', '39', '40', '41', '42', '43', '44', '45'],
    colors: [['Black', '#111827'], ['Brown', '#92400e'], ['Tan', '#b08050'], ['White', '#ffffff'], ['Navy', '#1e3a8a'], ['Grey', '#6b7280']],
    sets: [['Men’s sizes', '39, 40, 41, 42, 43, 44'], ['Women’s sizes', '35, 36, 37, 38, 39, 40'], ['Kids sizes', '25, 26, 27, 28, 29, 30, 31, 32']],
    categories: ['Men’s shoes', 'Women’s shoes', 'Kids shoes', 'Sandals', 'Sports shoes', 'Bags', 'Wallets & belts'],
  },
  {
    id: 'grocery', label: 'Grocery & food', labels: ['Pack size', 'Flavour'], expiry: true, icon: 'shopping-basket', blurb: 'Rice, oil, spices, snacks, drinks — loose or packed',
    feat: { variants: false, serial: false, expiry: true, packs: true, weight: true }, fields: ['Origin'],
    units: [['Piece', 'pcs'], ['Kilogram', 'kg'], ['Gram', 'g'], ['Litre', 'L'], ['Packet', 'pkt'], ['Dozen', 'dzn'], ['Box', 'box']],
    sizes: ['250 g', '500 g', '1 kg', '2 kg', '5 kg', '500 ml', '1 L', '2 L', '5 L'],
    colors: [],
    sets: [['Rice / flour packs', '1 kg, 2 kg, 5 kg'], ['Oil bottles', '1 L, 2 L, 5 L']],
    categories: ['Rice & flour', 'Oil & ghee', 'Spices', 'Snacks', 'Drinks', 'Dairy', 'Cleaning', 'Personal care'],
  },
  {
    id: 'electronics', label: 'Mobile & electronics', labels: ['Model', 'Colour'], expiry: false, icon: 'smartphone', blurb: 'Phones, chargers, earphones, gadgets with IMEI',
    feat: { variants: true, serial: true, expiry: false, packs: false, weight: false }, fields: ['Specs'],
    units: [['Piece', 'pcs'], ['Box', 'box'], ['Set', 'set']],
    sizes: [],
    colors: [['Black', '#111827'], ['White', '#ffffff'], ['Blue', '#2563eb'], ['Silver', '#c0c0c0'], ['Gold', '#d4af37'], ['Red', '#dc2626']],
    sets: [],
    categories: ['Mobile phones', 'Chargers & cables', 'Earphones', 'Covers & glass', 'Power banks', 'Smart watches', 'Accessories'],
  },
  {
    id: 'pharmacy', label: 'Pharmacy', labels: ['Strength', 'Pack'], expiry: true, icon: 'pill', blurb: 'Medicine by generic name, strength, batch & expiry', medicine: true,
    feat: { variants: false, serial: false, expiry: true, packs: true, weight: false }, fields: [],
    units: [['Strip', 'strip'], ['Box', 'box'], ['Bottle', 'btl'], ['Piece', 'pcs'], ['Tube', 'tube'], ['Vial', 'vial'], ['Sachet', 'sachet']],
    sizes: ['5 mg', '10 mg', '20 mg', '250 mg', '500 mg'],
    colors: [],
    sets: [],
    categories: ['Tablets', 'Syrups', 'Injections', 'Creams', 'Baby care', 'Medical devices'],
  },
  {
    id: 'general', label: 'General / mixed shop', labels: ['Size', 'Colour'], expiry: false, icon: 'store', blurb: 'A bit of everything — every option stays on',
    feat: { variants: true, serial: true, expiry: false, packs: true, weight: true }, fields: [],
    units: [['Piece', 'pcs'], ['Box', 'box'], ['Packet', 'pkt'], ['Kilogram', 'kg'], ['Litre', 'L'], ['Dozen', 'dzn']],
    sizes: ['Small', 'Medium', 'Large'],
    colors: [['Black', '#111827'], ['White', '#ffffff'], ['Red', '#dc2626'], ['Blue', '#2563eb'], ['Green', '#16a34a']],
    sets: [],
    categories: [],
  },
];

export const shopType = (id) => SHOP_TYPES.find((t) => t.id === id) || null;
