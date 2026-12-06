import { useSelector } from 'react-redux';
import { fileUrl } from '../../api/client';
import { fmtDateTime, fmtDate, num } from '../../utils/format';

/**
 * Thermal receipt (58/80 mm) for a sale or a quotation.
 * Shop Setup → Receipt chooses English or Bangla, and the Mushak-6.3 tax invoice layout
 * (VAT-registered shops: seller/buyer BIN, VAT rate and amount on every line).
 */
const T = {
  en: {
    phone: 'Phone', quotation: 'QUOTATION', quotationNo: 'Quotation', invoice: 'Invoice', date: 'Date', validUntil: 'Valid until',
    customer: 'Customer', cashier: 'Cashier', servedBy: 'Served by', exchange: 'EXCHANGE · returned from', ret: 'Return',
    subtotal: 'Subtotal', discount: 'Discount', vat: 'VAT', roundOff: 'Round off', points: 'Points', delivery: 'Delivery',
    total: 'TOTAL', exchangeCredit: 'Exchange credit', paid: 'Paid', cashBack: 'Cash back (exchange)', change: 'Change', due: 'DUE',
    nextPay: 'Next payment', saved: 'You saved (offers)', earned: 'Points earned', pointsTotal: 'total',
    quoteNote: 'Prices are valid until the date above. Stock is not reserved.', cancelled: 'CANCELLED', powered: 'Powered by BikriPro',
  },
  bn: {
    phone: 'ফোন', quotation: 'কোটেশন', quotationNo: 'কোটেশন নং', invoice: 'চালান নং', date: 'তারিখ', validUntil: 'মেয়াদ',
    customer: 'ক্রেতা', cashier: 'ক্যাশিয়ার', servedBy: 'বিক্রয়কর্মী', exchange: 'বদল · ফেরত চালান', ret: 'ফেরত',
    subtotal: 'মোট', discount: 'ছাড়', vat: 'ভ্যাট', roundOff: 'রাউন্ড অফ', points: 'পয়েন্ট', delivery: 'ডেলিভারি',
    total: 'সর্বমোট', exchangeCredit: 'বদলের জমা', paid: 'পরিশোধ', cashBack: 'ফেরত টাকা (বদল)', change: 'ফেরত', due: 'বাকি',
    nextPay: 'পরবর্তী পরিশোধ', saved: 'অফারে সাশ্রয়', earned: 'পয়েন্ট পেয়েছেন', pointsTotal: 'মোট',
    quoteNote: 'উপরের তারিখ পর্যন্ত দাম প্রযোজ্য। স্টক সংরক্ষিত নয়।', cancelled: 'বাতিল', powered: 'Powered by BikriPro',
  },
};
const BN_DIGITS = '০১২৩৪৫৬৭৮৯';
const BN_MONTHS = { Jan: 'জানু', Feb: 'ফেব্রু', Mar: 'মার্চ', Apr: 'এপ্রিল', May: 'মে', Jun: 'জুন', Jul: 'জুলাই', Aug: 'আগস্ট', Sep: 'সেপ্টে', Oct: 'অক্টো', Nov: 'নভে', Dec: 'ডিসে' };
const bnDigits = (v) => String(v ?? '').replace(/\d/g, (d) => BN_DIGITS[d]).replace(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/g, (m) => BN_MONTHS[m])
  .replace(/\bAM\b/g, 'পূর্বাহ্ণ').replace(/\bPM\b/g, 'অপরাহ্ণ');

export function Receipt({ sale, shop }) {
  const stored = useSelector((st) => st.settings.data);
  const s = shop || stored; // `shop` is passed on the public receipt page (no login)
  if (!sale) return null;
  const mushak = s.receipt_format === 'mushak' && !sale.is_quotation;
  const lang = mushak || s.receipt_language === 'bn' ? 'bn' : 'en';
  const t = T[lang];
  const d = lang === 'bn' ? bnDigits : (x) => x; // Bangla digits on a Bangla receipt
  const N = (v) => d(num(v));
  const width = `${Number(s.receipt_width_mm) || 80}mm`;
  const row = 'flex justify-between gap-2';
  const font = lang === 'bn' ? "'Hind Siliguri', 'Noto Sans Bengali', 'Nirmala UI', 'Vrinda', sans-serif" : 'ui-monospace, Menlo, Consolas, monospace';
  const discount = Number(sale.item_discount || 0) + Number(sale.invoice_discount || 0);
  const cancelled = sale.status === 'cancelled';

  return (
    <div style={{ width, padding: '3mm', fontFamily: font, fontSize: 11, lineHeight: 1.35, color: '#000', position: 'relative' }}>
      {cancelled && (
        <div style={{ textAlign: 'center', fontSize: 16, fontWeight: 800, letterSpacing: 3, border: '2px solid #000', margin: '0 0 6px', padding: '2px 0' }}>{t.cancelled}</div>
      )}
      {mushak ? <MushakHead s={s} sale={sale} d={d} /> : (
        <>
          <div style={{ textAlign: 'center', marginBottom: 6 }}>
            {s.shop_logo && <img src={fileUrl(s.shop_logo)} alt="" style={{ maxHeight: 40, margin: '0 auto 4px' }} />}
            <div style={{ fontSize: 14, fontWeight: 700 }}>{s.shop_name}</div>
            {s.shop_address && <div>{s.shop_address}</div>}
            {s.shop_phone && <div>{t.phone}: {d(s.shop_phone)}</div>}
            {s.shop_bin && <div>BIN: {d(s.shop_bin)}</div>}
          </div>
          <div style={{ borderTop: '1px dashed #000', borderBottom: '1px dashed #000', padding: '3px 0', margin: '4px 0' }}>
            {sale.is_quotation && <div style={{ textAlign: 'center', fontSize: 13, fontWeight: 700, letterSpacing: 2, marginBottom: 2 }}>{t.quotation}</div>}
            <div className={row}><span>{sale.is_quotation ? t.quotationNo : t.invoice}</span><b>{sale.invoice_no}</b></div>
            <div className={row}><span>{t.date}</span><span>{d(fmtDateTime(sale.sale_date))}</span></div>
            {sale.valid_until && <div className={row}><span>{t.validUntil}</span><b>{d(fmtDate(sale.valid_until))}</b></div>}
            {sale.customer && !sale.customer.is_walk_in && <div className={row}><span>{t.customer}</span><span>{sale.customer.name}</span></div>}
            {sale.customer?.phone && <div className={row}><span>{t.phone}</span><span>{d(sale.customer.phone)}</span></div>}
            <div className={row}><span>{t.cashier}</span><span>{sale.cashier}</span></div>
            {sale.salesperson && <div className={row}><span>{t.servedBy}</span><span>{sale.salesperson}</span></div>}
          </div>
        </>
      )}

      {mushak ? <MushakLines sale={sale} rate={Number(s.vat_percent) || 0} N={N} d={d} /> : sale.items.map((i) => (
        <div key={i.id} style={{ marginBottom: 3 }}>
          <div>{i.product_name}{i.variant_label ? ` (${i.variant_label})` : ''}</div>
          {i.serials?.length > 0 && <div style={{ fontSize: '0.9em' }}>SN: {i.serials.join(', ')}{i.warranty_until ? ` · Warranty till ${d(fmtDate(i.warranty_until))}` : ''}</div>}
          <div className={row}><span>{N(i.qty)} x {N(i.unit_price)}{i.discount > 0 ? ` -${N(i.discount)}` : ''}</span><span>{N(i.line_total)}</span></div>
        </div>
      ))}

      {sale.exchange && (
        <div style={{ borderTop: '1px dashed #000', marginTop: 4, paddingTop: 3 }}>
          <div style={{ fontWeight: 700 }}>{t.exchange} {sale.exchange.invoice_no}</div>
          {(sale.exchange.items || []).map((i, k) => (
            // eslint-disable-next-line react/no-array-index-key
            <div key={k} className={row}><span>{i.product_name}{i.variant_label ? ` (${i.variant_label})` : ''} x{N(i.qty)}</span><span>-{N(i.line_total)}</span></div>
          ))}
          <div className={row}><span>{t.ret} {sale.exchange.return_no}</span><span>-{N(sale.exchange.total_amount)}</span></div>
        </div>
      )}
      <div style={{ borderTop: '1px dashed #000', marginTop: 4, paddingTop: 3 }}>
        <div className={row}><span>{t.subtotal}</span><span>{N(sale.subtotal)}</span></div>
        {discount > 0 && <div className={row}><span>{t.discount}</span><span>-{N(discount)}</span></div>}
        {sale.vat_amount > 0 && <div className={row}><span>{t.vat}{s.vat_percent ? ` ${d(Number(s.vat_percent))}%` : ''}</span><span>{N(sale.vat_amount)}</span></div>}
        {sale.delivery_charge > 0 && <div className={row}><span>{t.delivery}</span><span>{N(sale.delivery_charge)}</span></div>}
        {sale.round_off > 0 && <div className={row}><span>{t.roundOff}</span><span>-{N(sale.round_off)}</span></div>}
        {sale.points_value > 0 && <div className={row}><span>{t.points} ({N(sale.points_redeemed)})</span><span>-{N(sale.points_value)}</span></div>}
        <div className={row} style={{ fontSize: 13, fontWeight: 700 }}><span>{t.total}</span><span>{s.currency_symbol} {N(sale.grand_total)}</span></div>
        {sale.exchange_credit > 0 && <div className={row}><span>{t.exchangeCredit}</span><span>-{N(sale.exchange_credit)}</span></div>}
        {(sale.payments || []).map((p, i) => <div key={p.id || i} className={row}><span>{t.paid} ({p.account_name})</span><span>{N(p.amount)}</span></div>)}
        {sale.exchange?.cash_refund > 0 && <div className={row} style={{ fontWeight: 700 }}><span>{t.cashBack}</span><span>{N(sale.exchange.cash_refund)}</span></div>}
        {sale.change_amount > 0 && <div className={row}><span>{t.change}</span><span>{N(sale.change_amount)}</span></div>}
        {sale.due_amount > 0 && (
          <>
            <div className={row} style={{ fontWeight: 700 }}><span>{t.due}</span><span>{N(sale.due_amount)}</span></div>
            {sale.next_payment_date && <div className={row}><span>{t.nextPay}</span><span>{d(fmtDate(sale.next_payment_date))}</span></div>}
          </>
        )}
        {sale.offer_discount > 0 && <div className={row} style={{ fontWeight: 700 }}><span>{t.saved}</span><span>{N(sale.offer_discount)}</span></div>}
        {sale.points_earned > 0 && <div className={row}><span>{t.earned}</span><span>+{N(sale.points_earned)} ({t.pointsTotal} {N(sale.customer?.loyalty_points)})</span></div>}
      </div>
      {mushak && (
        <div style={{ marginTop: 10, fontSize: 10 }}>
          <div>প্রতিষ্ঠান কর্তৃপক্ষের দায়িত্বপ্রাপ্ত ব্যক্তি: {sale.cashier}</div>
          <div style={{ marginTop: 14, borderTop: '1px solid #000', width: '55%', paddingTop: 1 }}>স্বাক্ষর ও সিল</div>
        </div>
      )}
      <div style={{ textAlign: 'center', marginTop: 8, borderTop: '1px dashed #000', paddingTop: 4 }}>
        <div>{sale.is_quotation ? t.quoteNote : s.invoice_footer}</div>
        <div style={{ fontSize: 9, marginTop: 2 }}>{t.powered}</div>
      </div>
    </div>
  );
}

/** Mushak-6.3 heading: the form's title and the seller / buyer / invoice details it asks for. */
function MushakHead({ s, sale, d }) {
  const line = { display: 'flex', justifyContent: 'space-between', gap: 6 };
  const buyer = sale.customer && !sale.customer.is_walk_in ? sale.customer : null;
  const time = String(sale.sale_date || '').slice(11, 16);
  return (
    <div style={{ marginBottom: 4 }}>
      <div style={{ textAlign: 'center' }}>
        <div style={{ fontSize: 10 }}>গণপ্রজাতন্ত্রী বাংলাদেশ সরকার · জাতীয় রাজস্ব বোর্ড</div>
        <div style={{ fontSize: 14, fontWeight: 700, marginTop: 2 }}>কর চালানপত্র</div>
        <div style={{ fontSize: 9 }}>[বিধি ৪০ এর উপ-বিধি (১) এর দফা (গ) ও দফা (চ) দ্রষ্টব্য]</div>
        <div style={{ display: 'inline-block', border: '1px solid #000', padding: '0 6px', marginTop: 2, fontWeight: 700 }}>মূসক-৬.৩</div>
      </div>
      <div style={{ borderTop: '1px dashed #000', marginTop: 4, paddingTop: 3 }}>
        <div>নিবন্ধিত ব্যক্তির নাম: <b>{s.shop_name}</b></div>
        <div>নিবন্ধিত ব্যক্তির বিআইএন: <b>{s.shop_bin ? d(s.shop_bin) : '—'}</b></div>
        <div>চালানপত্র ইস্যুর ঠিকানা: {s.shop_address || '—'}</div>
      </div>
      <div style={{ borderTop: '1px dashed #000', marginTop: 3, paddingTop: 3 }}>
        <div>ক্রেতার নাম: {buyer ? buyer.name : 'নগদ ক্রেতা'}</div>
        <div>ক্রেতার বিআইএন: {buyer?.bin ? d(buyer.bin) : '—'}</div>
        <div>ক্রেতার ঠিকানা: {buyer?.address || '—'}</div>
        <div>সরবরাহের গন্তব্যস্থল: {buyer?.address || s.shop_address || '—'}</div>
      </div>
      <div style={{ borderTop: '1px dashed #000', marginTop: 3, paddingTop: 3 }}>
        <div style={line}><span>চালানপত্র নম্বর</span><b>{sale.invoice_no}</b></div>
        <div style={line}><span>ইস্যুর তারিখ</span><span>{d(fmtDate(sale.sale_date))}</span></div>
        <div style={line}><span>ইস্যুর সময়</span><span>{d(time)}</span></div>
      </div>
    </div>
  );
}

/**
 * Mushak-6.3 lines: each item with its value, VAT rate and VAT amount. The invoice discount is shared over
 * the lines in proportion, so the line VAT adds up to the bill's VAT (the last line takes the paisa rounding).
 */
function MushakLines({ sale, rate, N, d }) {
  const lines = sale.items || [];
  const sum = lines.reduce((t, i) => t + Number(i.line_total), 0) || 1;
  const inv = Number(sale.invoice_discount || 0);
  let vatLeft = Number(sale.vat_amount || 0);
  const rows = lines.map((i, k) => {
    const value = Number(i.line_total) - (inv * Number(i.line_total)) / sum;
    const vat = k === lines.length - 1 ? vatLeft : Math.round(value * rate) / 100;
    vatLeft = Math.round((vatLeft - vat) * 100) / 100;
    return { ...i, value: Math.round(value * 100) / 100, vat };
  });
  const th = { textAlign: 'right', fontWeight: 700, borderBottom: '1px solid #000', padding: '1px 0' };
  const td = { textAlign: 'right', padding: '1px 0', verticalAlign: 'top' };
  return (
    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 10, margin: '4px 0' }}>
      <thead>
        <tr><th style={{ ...th, textAlign: 'left' }}>ক্র.</th><th style={{ ...th, textAlign: 'left' }}>পণ্যের বিবরণ</th><th style={th}>পরিমাণ</th><th style={th}>একক মূল্য</th><th style={th}>মূল্য</th><th style={th}>মূসক</th></tr>
      </thead>
      <tbody>
        {rows.map((i, k) => (
          <tr key={i.id || k}>
            <td style={{ ...td, textAlign: 'left' }}>{d(k + 1)}</td>
            <td style={{ ...td, textAlign: 'left' }}>{i.product_name}{i.variant_label ? ` (${i.variant_label})` : ''}</td>
            <td style={td}>{N(i.qty)}</td>
            <td style={td}>{N(i.unit_price)}</td>
            <td style={td}>{N(i.value)}</td>
            <td style={td}>{N(i.vat)}<div style={{ fontSize: 8 }}>{d(rate)}%</div></td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr><td colSpan={6} style={{ fontSize: 8.5, paddingTop: 2 }}>সম্পূরক শুল্ক: প্রযোজ্য নয় · মূল্য = ছাড়ের পর, মূসক ছাড়া</td></tr>
      </tfoot>
    </table>
  );
}

/**
 * Print any React node via the browser/Electron print dialog.
 * pageCss sets @page size (e.g. thermal 80mm or A4).
 */
export function printNode(renderTarget, pageCss = '@page { size: 80mm auto; margin: 0; }') {
  const style = document.createElement('style');
  style.id = 'bp-print-page';
  style.textContent = pageCss;
  document.getElementById('bp-print-page')?.remove();
  document.head.appendChild(style);
  // renderTarget is already mounted inside a .print-area element; give React a tick to paint
  setTimeout(() => {
    window.print();
    setTimeout(() => style.remove(), 500);
    // after the receipt goes to the printer: open the cash drawer when Shop Setup asks for it
    window.dispatchEvent(new CustomEvent('bp:printed'));
  }, 150);
  return renderTarget;
}
