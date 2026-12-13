import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSelector } from 'react-redux';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Pause, Printer, X, Repeat2, Coins, Undo2, History, Wallet, Maximize, Minimize, ArrowLeftRight,
  CalendarDays, FileText, Gift, BookOpen, Banknote, ShoppingCart, Pencil, UserRound, ChevronUp, Tag, MonitorSmartphone,
} from 'lucide-react';
import { can } from '../components/layout/nav';
import toast from 'react-hot-toast';
import api, { getBranch, getServerUrl } from '../api/client';
import useApi from '../hooks/useApi';
import { ProductPicker, PartyPicker } from '../components/Pickers';
import { OpenShift, CloseShift } from './DayClosing';
import PartyForm from '../components/PartyForm';
import { Modal } from '../components/ui';
import Select from '../components/ui/Select';
import { Receipt, printNode } from '../components/receipt/Receipt';
import ShareReceipt from '../components/ShareReceipt';
import CartTable from '../components/pos/CartTable';
import Catalog from '../components/pos/Catalog';
import PaymentModal from '../components/pos/PaymentModal';
import { NotesButton } from '../components/notes/Notes';
import RecentDrawer from '../components/pos/RecentDrawer';
import ExchangeModal from '../components/pos/ExchangeModal';
import { QuickExpense, QuotationModal, CancelInvoiceModal } from '../components/pos/SmallModals';
import InvoiceSearch from '../components/pos/InvoiceSearch';
import SerialPicker from '../components/pos/SerialPicker';
import { Kbd, TotalCell } from '../components/pos/parts';
import { POS_PILL, POS_BTN } from '../components/layout/AppLayout';
import { computeOffers } from '../utils/offers';
import { tk, num, variantLabel, cls, todayStr, fmtDateTime } from '../utils/format';
import { postToDisplay, openDisplay } from '../utils/customerDisplay';
import { kickDrawer } from '../utils/drawer';
import { confirmDialog } from '../components/ui/Dialogs';

// ---------------- cart state ----------------
const EMPTY = {
  items: [], customer: null, salesperson: '', invoiceDiscount: '', roundOff: '', pointsRedeem: '', note: '',
  holdId: null, quoteId: null, noOffers: false, exchange: null, leftover: 'cash', priceMode: 'retail', ref: '',
};
/** One id per checkout: a retried request (slow network) gives back the same invoice instead of a second one. */
const newRef = () => (globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`);
const fresh = () => ({ ...EMPTY, ref: newRef() });
const priceFor = (item, mode) => (mode === 'wholesale' && item.wholesale_price !== null && item.wholesale_price !== undefined && item.wholesale_price !== ''
  ? item.wholesale_price : item.retail_price ?? '');

function reducer(state, a) {
  switch (a.type) {
    case 'add': {
      const p = a.product;
      const i = state.items.findIndex((x) => x.variant_id === p.variant_id);
      const addQty = Number(a.qty) > 0 ? Number(a.qty) : 1;
      const more = a.serials || [];
      const extra = Number(a.discount) || 0; // pack price below the pieces' price
      if (i >= 0) {
        return { ...state, items: state.items.map((x, j) => (j !== i ? x : x.track_serial
          ? { ...x, serials: [...(x.serials || []), ...more], qty: (x.serials || []).length + more.length }
          : { ...x, qty: Math.round((Number(x.qty) + addQty) * 1000) / 1000, discount: extra ? String(Math.round(((Number(x.discount) || 0) + extra) * 100) / 100) : x.discount })) };
      }
      const item = {
        variant_id: p.variant_id, name: p.name, label: variantLabel(p), sku: p.sku, image_path: p.image_path,
        product_id: p.product_id, category_id: p.category_id, brand_id: p.brand_id, low_alert: p.low_stock_alert, size: p.size, color: p.color,
        retail_price: p.retail_price, wholesale_price: p.wholesale_price, stock: p.stock_qty, qty: p.track_serial ? more.length : addQty, discount: extra ? String(extra) : '',
        kind: p.kind || 'standard', unit: p.unit, track_serial: !!p.track_serial, serials: more, image_path: p.variant_image || p.image_path,
      };
      return { ...state, items: [...state.items, { ...item, unit_price: priceFor(item, state.priceMode) }] };
    }
    case 'set': return { ...state, items: state.items.map((x) => (x.variant_id === a.id ? { ...x, [a.key]: a.value } : x)) };
    case 'qty': return { ...state, items: state.items.map((x) => (x.variant_id === a.id ? { ...x, qty: Math.max(1, Number(x.qty) + a.delta) } : x)) };
    // serial-numbered line: the serials decide the quantity
    case 'serials': return { ...state, items: state.items.flatMap((x) => (x.variant_id !== a.id ? [x] : a.serials.length ? [{ ...x, serials: a.serials, qty: a.serials.length }] : [])) };
    case 'remove': return { ...state, items: state.items.filter((x) => x.variant_id !== a.id) };
    // a different customer: points typed for the previous one no longer apply
    case 'field': return a.key === 'customer' && a.value?.id !== state.customer?.id ? { ...state, customer: a.value, pointsRedeem: '' } : { ...state, [a.key]: a.value };
    case 'priceMode': return { ...state, priceMode: a.mode, items: state.items.map((x) => ({ ...x, unit_price: priceFor(x, a.mode) })) };
    case 'load': return { ...EMPTY, ...a.cart, ref: newRef() };
    case 'clear': return fresh();
    default: return state;
  }
}

// Each user keeps their own cart on this device (the next cashier never continues someone else's bill)
const cartKey = (userId, branch) => `bp_pos_cart_${getServerUrl()}_${userId || 'x'}_${branch}`;
const loadSaved = (key) => {
  try { localStorage.removeItem('bp_pos_cart'); } catch { /* older shared key */ }
  try {
    const c = { ...EMPTY, ...JSON.parse(localStorage.getItem(key)) };
    return c.ref ? c : { ...c, ref: newRef() };
  } catch { return fresh(); }
};
const n = (v) => Number(v) || 0;
const r2 = (x) => Math.round(x * 100) / 100;

export default function POS() {
  const settings = useSelector((s) => s.settings.data);
  const user = useSelector((s) => s.auth.user);
  const canDo = (k) => can(user, k);
  const branchSelection = user?.role === 'admin' ? getBranch() : null;
  const savedCartKey = cartKey(user?.id, branchSelection && branchSelection !== 'all' ? branchSelection : user?.branch_id || 'main');
  const [cart, rawDispatch] = useReducer(reducer, savedCartKey, loadSaved);
  const allowNegative = settings.allow_negative_stock === '1';
  /** Stops the cashier going over the stock here (unless Shop Setup allows selling below zero). */
  const dispatch = (a) => {
    const sl = (a.type === 'qty' || (a.type === 'set' && a.key === 'qty')) && cart.items.find((x) => x.variant_id === a.id && x.track_serial);
    if (sl) {
      if (a.type === 'qty' && a.delta < 0) rawDispatch({ type: 'serials', id: sl.variant_id, serials: sl.serials.slice(0, -1).length ? sl.serials.slice(0, -1) : sl.serials });
      else if (a.type === 'qty') askSerials({ variant_id: sl.variant_id, name: sl.name, size: sl.size, color: sl.color }, 1).then((more) => more && rawDispatch({ type: 'serials', id: sl.variant_id, serials: [...sl.serials, ...more] }));
      return;
    }
    if (!allowNegative && (a.type === 'qty' || (a.type === 'set' && a.key === 'qty'))) {
      const it = cart.items.find((x) => x.variant_id === a.id);
      const want = a.type === 'qty' ? n(it?.qty) + a.delta : n(a.value);
      if (it && it.stock !== undefined && it.stock !== null && want > n(it.stock) && want > n(it.qty)) {
        toast.error(`Only ${num(Math.max(n(it.stock), 0))} of ${it.name} in stock here`);
        if (a.type === 'set') rawDispatch({ ...a, value: String(Math.max(n(it.stock), 1)) });
        return;
      }
    }
    rawDispatch(a);
  };
  const [approval, setApproval] = useState(null); // { reasons, print, override } — manager PIN needed
  const [payments, setPayments] = useState([]); // [{account_id, amount, trx_ref}]
  const [oldDue, setOldDue] = useState({ amount: '', account_id: null }); // previous due taken with this bill (its own receipt)
  const [dueDate, setDueDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const [printSale, setPrintSale] = useState(null);
  const [payMode, setPayMode] = useState(null); // 'pay' | 'credit' | null
  const [drawer, setDrawer] = useState(null); // tab name or null
  const [quickAdd, setQuickAdd] = useState(null);
  const [pointsCustomer, setPointsCustomer] = useState(null);
  const [exOpen, setExOpen] = useState(false);
  const [expOpen, setExpOpen] = useState(false);
  const [quoteOpen, setQuoteOpen] = useState(false);
  const [pop, setPop] = useState(null); // 'disc' | 'round'
  const [selected, setSelected] = useState(null);
  const [sendSms, setSendSms] = useState(true);
  const [sheet, setSheet] = useState(false); // phone cart sheet
  const [full, setFull] = useState(false);
  const [now, setNow] = useState(new Date());
  const [reloadKey, setReloadKey] = useState(0);
  const [quoteKey, setQuoteKey] = useState(0);
  const [print, setPrintState] = useState(() => localStorage.getItem('bp_pos_print') !== '0');
  const setPrint = (v) => { setPrintState(v); try { localStorage.setItem('bp_pos_print', v ? '1' : '0'); } catch { /* ignore */ } };
  const [toolbarSlot, setToolbarSlot] = useState(null);
  useEffect(() => { setToolbarSlot(document.getElementById('pos-toolbar')); }, []);
  const searchRef = useRef(null);
  const popRef = useRef(null);

  const accounts = useApi('/accounts');
  const branches = useApi('/branches');
  const held = useApi('/sales/held');
  const offersApi = useApi('/offers/active');
  const staffApi = useApi('/staff/options');
  const shift = useApi('/cash-sessions/current');
  const shiftRequired = settings.shift_required === '1';
  const shiftBlocked = shiftRequired && (!shift.data?.session || Boolean(shift.error));
  const [shiftDialog, setShiftDialog] = useState(null);
  const workingBranch = branches.data?.current;
  const accList = (accounts.data?.data || []).filter((a) => a.is_active && (a.branch_id == null || String(a.branch_id) === String(workingBranch)));
  const cashAcc = accList.find((a) => a.type === 'cash');

  useEffect(() => { localStorage.setItem(savedCartKey, JSON.stringify(cart)); }, [cart, savedCartKey]);
  useEffect(() => { const id = setInterval(() => setNow(new Date()), 30000); return () => clearInterval(id); }, []);
  useEffect(() => {
    const onFs = () => setFull(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);
  useEffect(() => {
    if (!pop) return undefined;
    const close = (e) => popRef.current && !popRef.current.contains(e.target) && setPop(null);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [pop]);

  // ---------- totals ----------
  const offers = useMemo(
    () => (cart.noOffers ? { lines: {}, bill: null, total: 0 } : computeOffers(cart.items, offersApi.data, { manualInvoiceDiscount: cart.invoiceDiscount })),
    [cart.items, cart.noOffers, cart.invoiceDiscount, offersApi.data],
  );
  const t = useMemo(() => {
    const subtotal = cart.items.reduce((s, i) => s + n(i.qty) * n(i.unit_price), 0);
    const manualItemDiscount = cart.items.reduce((s, i) => s + n(i.discount), 0);
    const itemOffer = cart.items.reduce((s, i) => s + (offers.lines[i.variant_id]?.amount || 0), 0);
    const billOffer = offers.bill?.amount || 0;
    const taxable = subtotal - manualItemDiscount - itemOffer - n(cart.invoiceDiscount) - billOffer;
    const vat = Math.round(taxable * n(settings.vat_percent)) / 100;
    const pointValue = n(cart.pointsRedeem) * n(settings.loyalty_point_value || 1);
    const grand = Math.max(r2(taxable + vat - n(cart.roundOff) - pointValue), 0);
    const credit = n(cart.exchange?.credit);
    const net = Math.max(r2(grand - credit), 0);
    const leftover = Math.max(r2(credit - grand), 0);
    const tendered = payments.reduce((s, p) => s + n(p.amount), 0);
    return {
      subtotal, itemOffer, billOffer, offerTotal: r2(itemOffer + billOffer), manualDiscount: r2(manualItemDiscount + n(cart.invoiceDiscount)),
      lines: r2(subtotal - manualItemDiscount - itemOffer), billDiscount: r2(n(cart.invoiceDiscount) + billOffer + pointValue),
      vat, pointValue, grand, credit, net, leftover, tendered,
      change: Math.max(r2(tendered - net), 0), due: Math.max(r2(net - tendered), 0), qty: cart.items.reduce((s, i) => s + n(i.qty), 0),
    };
  }, [cart, payments, settings, offers]);
  // Customer display (second screen): mirror the cart; after a sale "thank you" stays until the next item
  const lastDone = useRef(null);
  const displayShop = useMemo(() => ({
    shop_name: settings.shop_name, shop_logo: settings.shop_logo, shop_phone: settings.shop_phone,
    shop_address: settings.shop_address, shop_email: settings.shop_email, shop_bin: settings.shop_bin,
  }), [settings]);
  useEffect(() => {
    if (!cart.items.length && lastDone.current) { postToDisplay({ shop: displayShop, done: lastDone.current, items: [] }); return; }
    lastDone.current = null;
    postToDisplay({
      shop: displayShop,
      customer: cart.customer && !cart.customer.is_walk_in ? cart.customer.name : null,
      customerAddress: cart.customer && !cart.customer.is_walk_in ? cart.customer.address || cart.customer.area : null,
      items: cart.items.map((i) => {
        const off = offers.lines[i.variant_id]?.amount || 0;
        return { name: i.name, label: i.label, qty: n(i.qty), price: n(i.unit_price), saved: r2(n(i.discount) + off), total: r2(n(i.qty) * n(i.unit_price) - n(i.discount) - off) };
      }),
      qty: t.qty, subtotal: r2(t.subtotal), discount: r2(t.subtotal - t.lines + t.billDiscount + n(cart.roundOff)), vat: t.vat, total: t.net,
    });
  }, [cart, offers, t, displayShop]);
  const cartQty = useMemo(() => Object.fromEntries(cart.items.map((i) => [i.variant_id, n(i.qty)])), [cart.items]);

  // ---------- actions ----------
  // Serial numbers: which pieces are sold (scan them or tick them)
  const [serialAsk, setSerialAsk] = useState(null);
  const takenSerials = () => cart.items.flatMap((x) => x.serials || []);
  const askSerials = (p, count) => new Promise((resolve) => setSerialAsk({ product: p, count, taken: takenSerials(), resolve }));

  const add = async (p, qtyIn = 1) => {
    let qty = qtyIn;
    let serials = [];
    let packDiscount = 0;
    const scan = p.scan;
    if (scan?.kind === 'pack' || scan?.kind === 'scale') {
      qty = n(scan.qty) * (n(qtyIn) || 1);
      if (scan.kind === 'pack' && scan.price !== null && scan.price !== undefined) packDiscount = Math.max(0, r2(qty * n(priceFor(p, cart.priceMode)) - n(scan.price) * (n(qtyIn) || 1)));
      if (scan.kind === 'scale' && !(qty > 0)) return toast.error('The scale label has no weight');
    }
    if (p.track_serial) {
      if (scan?.kind === 'serial') {
        if (scan.status !== 'in_stock') return toast.error(`Serial ${scan.serial} was already sold`);
        if (takenSerials().includes(scan.serial)) return toast.error(`Serial ${scan.serial} is already in the cart`);
        serials = [scan.serial];
      } else {
        serials = await askSerials(p, Math.max(1, Math.round(n(qty))));
        if (!serials) return;
      }
      qty = serials.length;
    }
    // pharmacy: medicine that needs a prescription — remind the cashier once per bill line
    if (p.custom?.Prescription === 'Yes' && !cart.items.some((x) => x.variant_id === p.variant_id)) toast(`${p.name}: check the prescription`, { icon: '℞', duration: 4000 });
    if (p.kind === 'service') { rawDispatch({ type: 'add', product: p, qty }); setSelected(p.variant_id); return; }
    const inCart = n(cart.items.find((x) => x.variant_id === p.variant_id)?.qty);
    if (!allowNegative && inCart + n(qty) > n(p.stock_qty)) {
      toast.error(n(p.stock_qty) <= 0 ? `${p.name} is out of stock here` : `Only ${num(p.stock_qty)} of ${p.name} in stock here`);
      return;
    }
    if (p.retail_price === null && !(cart.priceMode === 'wholesale' && p.wholesale_price !== null)) toast('No selling price set — type it in the cart', { icon: '⚠️' });
    if (n(p.stock_qty) <= 0) toast(`${p.name} is out of stock here`, { icon: '📦' });
    if (p.expiry_date && String(p.expiry_date).slice(0, 10) < todayStr()) toast.error(`${p.name} is past its expiry date (${String(p.expiry_date).slice(0, 10)})`, { duration: 5000 });
    if (scan?.kind === 'pack') toast.success(`1 ${p.pack_name || 'pack'} = ${num(qty)} ${p.unit || 'pcs'}${packDiscount ? ` · pack price ${tk(scan.price)}` : ''}`);
    rawDispatch({ type: 'add', product: p, qty, serials, discount: packDiscount });
    setSelected(p.variant_id);
  };
  // Product picked in the Ctrl+K search (cashiers): add it to the cart
  const location = useLocation();
  const goTo = useNavigate();
  useEffect(() => {
    const p = location.state?.addProduct;
    if (!p) return;
    goTo('.', { replace: true, state: null });
    api.get(`/products/lookup/${encodeURIComponent(p.sku || p.barcode)}`).then((r) => add(r.data)).catch(() => add(p));
  }, [location.state]); // eslint-disable-line react-hooks/exhaustive-deps
  const reset = () => {
    const sp = cart.salesperson; const mode = cart.priceMode;
    dispatch({ type: 'clear' });
    if (sp) dispatch({ type: 'field', key: 'salesperson', value: sp });
    if (mode !== 'retail') dispatch({ type: 'priceMode', mode });
    setPayments([]); setDueDate(''); setSelected(null); setSendSms(true); setOldDue({ amount: '', account_id: null });
  };
  const reloadAll = () => { setReloadKey((k) => k + 1); held.reload(); accounts.reload(); shift.reload(); };

  const hold = async () => {
    if (!cart.items.length) return toast.error('Cart is empty');
    try {
      const { data } = await api.post('/sales/hold', { cart, customer_id: cart.customer?.id || null, note: cart.note || null, total: t.net, replace_id: cart.holdId || undefined });
      toast.success(`${data.hold_ref} held — serve the next customer`);
      reset(); held.reload();
    } catch (e) { toast.error(e.message); }
  };

  const quoteDoc = (c, meta, total) => ({
    is_quotation: true, invoice_no: meta.hold_ref, sale_date: meta.created_at || new Date().toISOString(), valid_until: meta.valid_until,
    customer: c.customer, cashier: meta.cashier || user?.name, salesperson: null, payments: [],
    items: c.items.map((i) => {
      const off = c.quote?.lines?.[i.variant_id] || 0;
      return { id: i.variant_id, product_name: i.name, variant_label: i.label, qty: n(i.qty), unit_price: n(i.unit_price), discount: r2(n(i.discount) + off), line_total: r2(n(i.qty) * n(i.unit_price) - n(i.discount) - off) };
    }),
    subtotal: c.quote?.subtotal ?? 0, item_discount: c.quote?.item_discount ?? 0, invoice_discount: c.quote?.invoice_discount ?? 0,
    vat_amount: c.quote?.vat ?? 0, round_off: n(c.roundOff), points_value: 0, grand_total: total,
  });
  const saveQuote = async ({ valid_until, note, print }) => {
    try {
      const snapshot = {
        ...cart, holdId: null, exchange: null,
        quote: {
          lines: Object.fromEntries(Object.entries(offers.lines).map(([k, v]) => [k, v.amount])),
          subtotal: t.subtotal, item_discount: r2(cart.items.reduce((s, i) => s + n(i.discount), 0) + t.itemOffer),
          invoice_discount: r2(n(cart.invoiceDiscount) + t.billOffer), vat: t.vat,
        },
      };
      const { data } = await api.post('/sales/hold', { kind: 'quotation', cart: snapshot, customer_id: cart.customer?.id || null, note: note || null, valid_until, total: t.grand });
      toast.success(`${data.hold_ref} saved`);
      setQuoteOpen(false); setQuoteKey((k) => k + 1);
      if (print) { setPrintSale(quoteDoc(snapshot, { hold_ref: data.hold_ref, valid_until }, t.grand)); printNode(); }
      reset();
    } catch (e) { toast.error(e.message); }
  };
  const printQuotation = async (id) => {
    try {
      const { data } = await api.get(`/sales/held/${id}`);
      setPrintSale(quoteDoc({ ...data.cart, customer: data.cart.customer }, data, n(data.total))); printNode();
    } catch (e) { toast.error(e.message); }
  };
  // Invoice picked in the invoice search box: show it (print, send, cancel)
  const [invView, setInvView] = useState(null);
  const [invCancel, setInvCancel] = useState(null);
  const openInvoice = async (r) => { try { setInvView((await api.get(`/sales/${r.id}`)).data); } catch (e) { toast.error(e.message); } };
  const printOld = async (id) => {
    try { const { data } = await api.get(`/sales/${id}`); setPrintSale(data); printNode(); } catch (e) { toast.error(e.message); }
  };
  const retrieve = async (h) => {
    try {
      const { data } = await api.get(`/sales/held/${h.id}`);
      if (cart.items.length && !(await confirmDialog({ title: 'Replace the current cart?', message: 'The items in the cart now will be removed.', confirmText: 'Replace' }))) return;
      const { quote, ...c } = data.cart;
      dispatch({ type: 'load', cart: { ...c, holdId: data.kind === 'hold' ? h.id : null, quoteId: data.kind === 'quotation' ? h.id : null } });
      setPayments([]); setDrawer(null);
      toast.success(`${h.hold_ref} loaded`);
    } catch (e) { toast.error(e.message); }
  };

  const validate = () => {
    if (!cart.items.length) { toast.error('Cart is empty'); return false; }
    if (cart.items.some((i) => i.unit_price === '' || i.unit_price === null)) { toast.error('Enter a price for every item'); return false; }
    if (shiftBlocked) return false;
    return true;
  };
  const openPay = (mode = 'pay') => { if (validate()) setPayMode(mode); };

  const complete = async (print, override, approvalPin) => {
    if (busy || !validate()) return;
    const pays = override || payments;
    const tendered = pays.reduce((s, p) => s + n(p.amount), 0);
    const due = Math.max(r2(t.net - tendered), 0);
    if (due > 0.009) {
      if (!cart.customer || cart.customer.is_walk_in) { toast.error('Select a customer for a credit (due) sale'); setPayMode((m) => m || 'credit'); return; }
      if (!dueDate) { toast.error('Select the next payment date'); setPayMode((m) => m || 'credit'); return; }
    }
    setBusy(true);
    try {
      const body = {
        customer_id: cart.customer?.id || null,
        items: cart.items.map((i) => {
          const o = offers.lines[i.variant_id];
          return { variant_id: i.variant_id, qty: n(i.qty), unit_price: n(i.unit_price), discount: n(i.discount) + (o?.amount || 0), offer_id: o?.offer_id || null, offer_discount: o?.amount || 0, serials: i.serials?.length ? i.serials : undefined };
        }),
        invoice_discount: n(cart.invoiceDiscount) + t.billOffer, bill_offer_id: offers.bill?.offer_id || null, bill_offer_discount: t.billOffer,
        round_off: n(cart.roundOff), points_redeem: n(cart.pointsRedeem), salesperson_id: cart.salesperson || null,
        payments: pays.filter((p) => n(p.amount) > 0).map((p) => ({ ...p, amount: n(p.amount) })),
        next_payment_date: due > 0.009 ? dueDate : null, note: cart.note || null, hold_id: cart.holdId, quote_id: cart.quoteId || null, send_sms: sendSms,
        price_mode: cart.priceMode, client_ref: cart.ref, approval_pin: approvalPin || undefined,
        old_due: !cart.exchange && n(oldDue.amount) > 0 && cart.customer && !cart.customer.is_walk_in
          ? { amount: n(oldDue.amount), account_id: oldDue.account_id || pays.find((p) => n(p.amount) > 0)?.account_id || cashAcc?.id } : undefined,
      };
      const { data } = cart.exchange
        ? await api.post('/sales/exchange', {
          ...body, sale_id: cart.exchange.sale_id, leftover: cart.leftover,
          return_items: cart.exchange.items.map((r) => ({ sale_item_id: r.sale_item_id, qty: r.qty, restock: r.restock !== false, serials: r.serials })),
        })
        : await api.post('/sales', body);
      toast.success(cart.exchange ? `Exchange done — ${data.invoice_no}` : `${data.invoice_no} completed`);
      if (data.old_due_collection) toast.success(`Previous due ${tk(data.old_due_collection.amount)} taken — receipt ${data.old_due_collection.receipt_no}`);
      reset(); setPayMode(null); setSheet(false); reloadAll();
      setApproval(null);
      lastDone.current = {
        invoiceNo: data.invoice_no,
        lines: (Array.isArray(data.items) ? data.items : []).map((item) => ({
          id: item.id, name: item.product_name, variant: item.variant_label,
          qty: item.qty, price: item.unit_price, amount: item.line_total,
        })),
        total: data.grand_total, paid: data.paid_amount, change: data.change_amount, due: data.due_amount,
      };
      postToDisplay({ shop: displayShop, done: lastDone.current, items: [] });
      // Cash drawer on a serial port (Shop Setup → Receipt): open it when cash was taken
      if (settings.cash_drawer === 'serial' && pays.some((p) => n(p.amount) > 0 && accList.find((a) => a.id === p.account_id)?.type === 'cash')) {
        kickDrawer().then((ok) => { if (!ok) toast('Cash drawer: choose its port in Shop Setup → Receipt', { icon: '🗄️' }); }).catch((e) => toast.error(`Cash drawer: ${e.message}`));
      }
      if (print) { setPrintSale(data); printNode(); } else setDone(data);
    } catch (e) {
      const d = e.response?.data?.details;
      if (d?.approval_required) setApproval({ reasons: d.reasons || [], print, override: pays });
      else toast.error(e.message);
    } finally { setBusy(false); }
  };
  const quickCash = () => {
    if (!validate()) return;
    if (!cashAcc) return toast.error('No cash account found');
    const pays = t.net > 0 ? [{ account_id: cashAcc.id, amount: String(t.net), trx_ref: '' }] : [];
    setPayments(pays);
    complete(false, pays);
  };
  const clearCart = async () => { if ((cart.items.length || cart.customer) && (await confirmDialog({ title: 'Clear the whole cart?', danger: true, confirmText: 'Clear cart' }))) reset(); };
  const roundDown = (step) => {
    const before = t.grand + n(cart.roundOff);
    const r = Math.round((before % step) * 100) / 100;
    dispatch({ type: 'field', key: 'roundOff', value: r ? String(r) : '' });
  };
  const toggleFull = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.()).catch?.(() => {});

  // Keyboard: F2 search · F4/F8 hold · F6 credit · F9 cash / complete · F10 pay / complete & print
  useEffect(() => {
    const onKey = (e) => {
      if (shiftBlocked || shiftDialog) return;
      if (e.key === 'Escape') {
        if (payMode || drawer || pop || quoteOpen || expOpen || exOpen || quickAdd || pointsCustomer || done || sheet || approval) return;
        if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName) && e.target.value) return; // let Esc clear a typed search first
        if (cart.items.length || cart.customer) { e.preventDefault(); clearCart(); }
        return;
      }
      if (!/^F(2|4|6|8|9|10)$/.test(e.key)) return;
      if (quoteOpen || expOpen || exOpen || quickAdd || pointsCustomer || done || approval) return;
      e.preventDefault();
      if (payMode) {
        if (e.key === 'F9') complete(false);
        if (e.key === 'F10') complete(print);
        return;
      }
      if (e.key === 'F2') searchRef.current?.focus();
      if (e.key === 'F4' || e.key === 'F8') hold();
      if (e.key === 'F6') openPay('credit');
      if (e.key === 'F9') quickCash();
      if (e.key === 'F10') openPay('pay');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const customerPoints = n(cart.customer?.loyalty_points);
  const giveBack = Boolean(cart.exchange) && t.leftover > 0; // exchange where the shop pays the customer back
  const canRedeem = cart.customer && settings.loyalty_enabled === '1' && customerPoints >= n(settings.loyalty_min_redeem_points);
  const shiftOn = shift.data?.session;
  const offerCount = new Set([...Object.values(offers.lines).map((o) => o.offer_id), ...(offers.bill ? [offers.bill.offer_id] : [])]).size;
  const dateText = `${now.toLocaleDateString('en-GB', { weekday: 'short' })}, ${now.getDate()} ${now.toLocaleDateString('en-GB', { month: 'short' })} · ${now.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true })}`;

  // ---------------- toolbar (rendered into the POS top bar) ----------------
  const shiftSince = shiftOn?.opened_at ? new Date(String(shiftOn.opened_at).replace(' ', 'T')).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false }) : '';
  const toolbar = (
    <>
      <Link to="/day-closing" title={shiftOn ? 'Your shift is open — Day Closing' : 'Open your shift in Day Closing'}
        className={cls(POS_PILL, 'hidden lg:inline-flex', !shiftOn && settings.shift_required === '1' && '!border-rose-300 !bg-rose-50 !text-rose-700 dark:!border-rose-800 dark:!bg-rose-900/20 dark:!text-rose-300')}>
        <span className={cls('h-[7px] w-[7px] rounded-full', shiftOn ? 'bg-emerald-500 shadow-[0_0_0_3px_theme(colors.emerald.100)] dark:shadow-[0_0_0_3px_rgb(6_78_59/.6)]' : 'bg-slate-300 dark:bg-slate-600')} />
        {shiftOn ? `Shift open · ${shiftOn.user_name || user?.name}${shiftSince ? ` · since ${shiftSince}` : ''}` : 'No shift open'}
      </Link>
      <span className={cls(POS_PILL, 'hidden tabular-nums 2xl:inline-flex')}><CalendarDays className="h-[15px] w-[15px]" />{dateText}</span>
      <div className="flex-1" />
      <NotesButton className={POS_BTN} compact />
      <button type="button" className={cls(POS_BTN, 'relative')} onClick={() => setDrawer('held')} title="Held bills">
        <Pause className="h-[15px] w-[15px]" /><span className="hidden md:inline">Held</span>
        {held.data?.length > 0 && <span className="absolute -right-1.5 -top-1.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full border-2 border-white bg-rose-600 px-1 text-[10.5px] font-bold text-white dark:border-slate-900">{held.data.length}</span>}
      </button>
      <button type="button" className={POS_BTN} onClick={() => setDrawer('sales')} title="Recent transactions"><History className="h-[15px] w-[15px]" /><span className="hidden md:inline">Recent</span></button>
      {canDo('sales.return') && <button type="button" className={cls(POS_BTN, 'hidden sm:inline-flex', cart.exchange && '!border-amber-400 !text-amber-700')} onClick={() => setExOpen(true)} title="Exchange"><ArrowLeftRight className="h-[15px] w-[15px]" /><span className="hidden xl:inline">Exchange</span></button>}
      {canDo('expenses') && <button type="button" className={cls(POS_BTN, 'hidden sm:inline-flex')} onClick={() => setExpOpen(true)} title="Add expense"><Wallet className="h-[15px] w-[15px]" /><span className="hidden xl:inline">Expense</span></button>}
      <button type="button" className={POS_BTN} title={shiftOn ? 'Close shift' : 'Open shift'} disabled={shift.loading && !shift.data} onClick={() => setShiftDialog(shiftOn ? 'close' : 'open')}><Coins className="h-[15px] w-[15px]" /><span className="hidden xl:inline">{shiftOn ? 'Close shift' : 'Open shift'}</span></button>
      <button type="button" className={cls(POS_BTN, 'hidden lg:inline-flex')} title="Customer display — open it on the screen facing the customer" aria-label="Customer display" onClick={openDisplay}><MonitorSmartphone className="h-[15px] w-[15px]" /></button>
      <button type="button" className={cls(POS_BTN, 'hidden sm:inline-flex')} title={full ? 'Exit full screen' : 'Full screen'} aria-label="Full screen" onClick={toggleFull}>{full ? <Minimize className="h-[15px] w-[15px]" /> : <Maximize className="h-[15px] w-[15px]" />}</button>
    </>
  );

  // ---------------- cart card ----------------
  const chip = 'inline-flex h-[26px] items-center gap-1 rounded-full px-2.5 text-[11.5px] font-bold transition';
  const cartCard = (
    <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgb(15_23_42/.05),0_1px_3px_rgb(15_23_42/.04)] dark:border-slate-800 dark:bg-slate-900">
      {/* search + customer */}
      <div className="grid gap-2.5 px-3.5 pb-2.5 pt-3.5 sm:grid-cols-[9.5rem_minmax(0,1fr)] xl:grid-cols-[10.5rem_minmax(0,1.55fr)_minmax(0,0.85fr)]">
        <InvoiceSearch onPick={openInvoice} />
        <ProductPicker variant="pos" onPick={add} autoFocus inputRef={searchRef} placeholder="Scan barcode or type product name, SKU…" suffix={<Kbd>F2</Kbd>} />
        <div className="min-w-0 sm:col-span-2 xl:col-span-1"><CustomerBox customer={cart.customer} onChange={(c) => dispatch({ type: 'field', key: 'customer', value: c })} onAdd={(query) => setQuickAdd({ query })} loyalty={settings.loyalty_enabled === '1'} onPoints={setPointsCustomer} /></div>
      </div>

      {/* meta row */}
      <div className="flex flex-wrap items-center gap-2 px-3.5 pb-2.5">
        {staffApi.data?.length > 0 && (
          <>
            <span className="text-xs text-slate-500 dark:text-slate-400">Sales person</span>
            <div className="w-[8.5rem]">
              <Select className={cls(chip, 'w-full border border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300')} value={String(cart.salesperson || '')} onChange={(e) => dispatch({ type: 'field', key: 'salesperson', value: e.target.value })} aria-label="Sales person">
                <option value="" data-icon={UserRound}>Not set</option>{staffApi.data.map((x) => <option key={x.id} value={String(x.id)} data-icon={UserRound}>{x.name}</option>)}
              </Select>
            </div>
          </>
        )}
        <span className="ml-1.5 text-xs text-slate-500 dark:text-slate-400">Price</span>
        {[['retail', 'Retail'], ['wholesale', 'Wholesale']].map(([k, l]) => (
          <button type="button" key={k} onClick={() => dispatch({ type: 'priceMode', mode: k })}
            className={cls(chip, cart.priceMode === k ? 'bg-ocean-50 text-ocean-700 dark:bg-ocean-900/40 dark:text-ocean-200' : 'border border-slate-200 bg-slate-50 text-slate-500 hover:text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400')}>{l}</button>
        ))}
        {(offersApi.data?.length > 0) && (
          <button type="button" onClick={() => dispatch({ type: 'field', key: 'noOffers', value: !cart.noOffers })}
            title={cart.noOffers ? 'Offers are off for this bill — click to turn on' : 'Click to turn offers off for this bill'}
            className={cls(chip, 'ml-auto', cart.noOffers ? 'border border-slate-200 bg-slate-50 text-slate-500 line-through dark:border-slate-700 dark:bg-slate-800' : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300')}>
            <Tag className="h-[15px] w-[15px]" /> {cart.noOffers ? 'Offers off' : offerCount ? `${offerCount} offer${offerCount > 1 ? 's' : ''} applied · saved ${tk(t.offerTotal)}` : 'Offers on'}
          </button>
        )}
      </div>

      {/* exchange banner */}
      {cart.exchange && (
        <div className="mx-3.5 mb-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm dark:border-amber-900/50 dark:bg-amber-950/30">
          <div className="flex items-center gap-2">
            <Repeat2 className="h-4 w-4 shrink-0 text-amber-600" />
            <p className="min-w-0 flex-1 font-semibold text-amber-800 dark:text-amber-300">Exchange for {cart.exchange.invoice_no} · returned {tk(cart.exchange.credit)}</p>
            <button type="button" className="text-xs font-semibold text-rose-600 hover:underline" onClick={() => dispatch({ type: 'field', key: 'exchange', value: null })}>Cancel exchange</button>
          </div>
          <p className="mt-0.5 truncate text-xs text-amber-900/80 dark:text-amber-200/80">
            <Undo2 className="mr-1 inline h-3 w-3" />{cart.exchange.items.map((r) => `${r.name}${r.label ? ` (${r.label})` : ''} × ${num(r.qty)}`).join(', ')}
          </p>
          {t.leftover > 0 && (
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
              <span className="font-semibold text-amber-800 dark:text-amber-300">Balance {tk(t.leftover)}:</span>
              {[['cash', 'Give cash back'], ['credit', 'Keep as customer credit']].map(([k, l]) => (
                <button type="button" key={k} disabled={k === 'credit' && (!cart.customer || cart.customer.is_walk_in)} onClick={() => dispatch({ type: 'field', key: 'leftover', value: k })}
                  className={cls('chip bg-white disabled:opacity-40 dark:bg-slate-800', (cart.leftover || 'cash') === k && 'chip-active')}>{l}</button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* lines */}
      <div className="min-h-0 flex-1 overflow-y-auto border-t border-slate-200 dark:border-slate-800">
        <CartTable items={cart.items} offers={offers} offerList={offersApi.data} dispatch={dispatch} selected={selected} onSelect={setSelected} />
      </div>

      {/* totals strip */}
      <div ref={popRef} className="relative grid grid-cols-3 border-t border-slate-200 dark:border-slate-800 sm:grid-cols-[repeat(5,minmax(0,1fr))_minmax(max-content,1.9fr)]">
        <TotalCell label="Items" value={<>{num(t.qty)} <span className="text-xs font-semibold text-slate-500">pcs</span></>} />
        <TotalCell label="Subtotal" value={tk(t.lines)} />
        <TotalCell label="Discount" icon={Pencil} value={t.billDiscount > 0 ? `− ${tk(t.billDiscount)}` : tk(0)}
          tone={t.billDiscount > 0 ? 'text-rose-600 dark:text-rose-400' : ''} onClick={() => setPop(pop === 'disc' ? null : 'disc')} active={pop === 'disc'} />
        <TotalCell label={`VAT ${n(settings.vat_percent)}%`} icon={Pencil} value={tk(t.vat)} onClick={() => setPop(pop === 'vat' ? null : 'vat')} active={pop === 'vat'} />
        <TotalCell label="Round off" value={n(cart.roundOff) ? `− ${tk(cart.roundOff)}` : tk(0)} tone={n(cart.roundOff) ? '!text-slate-500 dark:!text-slate-400' : ''} onClick={() => setPop(pop === 'round' ? null : 'round')} active={pop === 'round'} />
        <div className={cls('col-span-3 flex items-center justify-between gap-3 px-4 py-2.5 text-white sm:col-span-1',
          giveBack ? 'bg-gradient-to-br from-[#f5b642] to-[#dc8a12] dark:from-[#d99a2b] dark:to-[#a8660a]' : 'bg-gradient-to-br from-[#1a7cee] to-[#0b5cc0] dark:from-[#1d6fd6] dark:to-[#134a95]')}>
          <div className="min-w-0">
            <p className={cls('whitespace-nowrap font-bold uppercase', giveBack ? 'text-[14px] tracking-[.06em] drop-shadow-sm' : 'text-[10.5px] tracking-[.08em] opacity-85')}>{cart.exchange ? (t.leftover > 0 ? 'Give back' : 'Customer pays') : 'Total payable'}</p>
            {cart.exchange ? <p className={cls('truncate opacity-90', giveBack ? 'text-[12px] font-semibold' : 'text-[11px]')}>New {tk(t.grand)} − returned {tk(t.credit)}</p>
              : canRedeem && !n(cart.pointsRedeem) ? <p className="text-[11px] leading-tight opacity-85">Points value {tk(customerPoints * n(settings.loyalty_point_value || 1))}<br />available</p> : null}
          </div>
          <p className="whitespace-nowrap text-[24px] font-extrabold tabular-nums leading-none tracking-[-.02em] 2xl:text-[28px]">{tk(cart.exchange && t.leftover > 0 ? t.leftover : t.net)}</p>
        </div>

        {pop === 'disc' && (
          <div className="absolute bottom-full left-[25%] z-20 mb-2 w-72 rounded-2xl border border-slate-200 bg-white p-4 shadow-xl animate-[bpPopUp_150ms_ease-out] dark:border-slate-700 dark:bg-slate-900">
            <p className="mb-2 text-sm font-bold">Discount on this bill</p>
            <label className="block text-xs font-semibold text-slate-500">Bill discount (৳)
              <input className="input mt-1" inputMode="decimal" autoFocus value={cart.invoiceDiscount} onChange={(e) => dispatch({ type: 'field', key: 'invoiceDiscount', value: e.target.value.replace(/[^\d.]/g, '') })} placeholder="0" />
            </label>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {[5, 10, 15].map((p) => (
                <button type="button" key={p} className="chip" onClick={() => dispatch({ type: 'field', key: 'invoiceDiscount', value: String(Math.round((t.subtotal - t.itemOffer - cart.items.reduce((s, i) => s + n(i.discount), 0)) * p) / 100) })}>{p}%</button>
              ))}
            </div>
            {canRedeem && (
              <label className="mt-3 block text-xs font-semibold text-slate-500">Use loyalty points (max {num(customerPoints)})
                <input className="input mt-1" inputMode="numeric" value={cart.pointsRedeem} onChange={(e) => dispatch({ type: 'field', key: 'pointsRedeem', value: String(Math.min(n(e.target.value.replace(/\D/g, '')), customerPoints) || '') })} placeholder="0" />
              </label>
            )}
            {t.manualDiscount - n(cart.invoiceDiscount) > 0 && <p className="mt-2 text-xs text-slate-500">Line discounts: {tk(t.manualDiscount - n(cart.invoiceDiscount))}</p>}
            {offers.bill && <p className="mt-1 text-xs text-emerald-600">{offers.bill.name}: − {tk(t.billOffer)}</p>}
          </div>
        )}
        {pop === 'vat' && (
          <div className="absolute bottom-full left-[38%] z-20 mb-2 w-64 rounded-2xl border border-slate-200 bg-white p-4 text-sm shadow-xl animate-[bpPopUp_150ms_ease-out] dark:border-slate-700 dark:bg-slate-900">
            <p className="font-bold">VAT {n(settings.vat_percent)}%</p>
            <p className="mt-1 text-xs text-slate-500">VAT is added on the bill after discounts. Change the rate in Shop Setup → Shop info.</p>
            {canDo('settings') && <Link to="/settings" className="mt-2 inline-block text-xs font-bold text-ocean-600 hover:underline">Open Shop Setup →</Link>}
          </div>
        )}
        {pop === 'round' && (
          <div className="absolute bottom-full left-[52%] z-20 mb-2 w-72 rounded-2xl border border-slate-200 bg-white p-4 shadow-xl animate-[bpPopUp_150ms_ease-out] dark:border-slate-700 dark:bg-slate-900">
            <p className="mb-2 text-sm font-bold">Waive loose change</p>
            <div className="flex flex-wrap gap-1.5">
              {[5, 10, 20, 50, 100].map((s) => <button type="button" key={s} className="chip" onClick={() => roundDown(s)}>Round to {s}</button>)}
            </div>
            <label className="mt-3 block text-xs font-semibold text-slate-500">Or type the amount (৳)
              <input className="input mt-1" inputMode="decimal" value={cart.roundOff} onChange={(e) => dispatch({ type: 'field', key: 'roundOff', value: e.target.value.replace(/[^\d.]/g, '') })} placeholder="0" />
            </label>
          </div>
        )}
      </div>
    </section>
  );

  const act = 'inline-flex h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border px-3.5 text-[13px] font-bold transition disabled:opacity-40';
  const plain = cls(act, 'border-slate-200 bg-white text-slate-700 hover:border-ocean-300 hover:text-ocean-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200');
  const empty = !cart.items.length;
  const slot = typeof document !== 'undefined' ? toolbarSlot : null;

  if (shiftBlocked) {
    return (
      <main className="grid min-h-[calc(100dvh-60px)] place-items-center p-4">
        <section aria-labelledby="pos-shift-title" className="card w-full max-w-md p-7 text-center sm:p-9">
          <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-2xl bg-ocean-50 text-ocean-600 dark:bg-ocean-900/40 dark:text-ocean-300">
            <Coins className="h-7 w-7" aria-hidden="true" />
          </div>
          <h1 id="pos-shift-title" className="text-xl font-bold">Open a shift to start selling</h1>
          {shift.error ? (
            <>
              <p role="alert" className="mt-2 text-sm text-slate-500 dark:text-slate-400">Could not check your shift status.</p>
              <button type="button" className="btn-secondary mt-5" onClick={shift.reload}>Retry</button>
            </>
          ) : !shift.data ? (
            <p role="status" className="mt-2 text-sm text-slate-500 dark:text-slate-400">Checking your shift…</p>
          ) : (
            <>
              <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">Count the cash in your drawer, then open your shift to use the POS.</p>
              <button type="button" className="btn-primary mt-5" onClick={() => setShiftDialog('open')}>Open shift</button>
            </>
          )}
        </section>
        {shiftDialog === 'open' && <OpenShift onClose={() => setShiftDialog(null)} onDone={shift.reload} />}
      </main>
    );
  }

  return (
    <div className="flex h-[calc(100vh-60px)] flex-col">
      {slot && createPortal(toolbar, slot)}

      {/* work area */}
      <div className="grid min-h-0 flex-1 gap-3.5 px-3 py-3 sm:px-[18px] sm:py-3.5 lg:grid-cols-[minmax(0,1fr)_min(36%,35rem)]">
        <div className="hidden min-h-0 lg:flex lg:flex-col">{cartCard}</div>
        <Catalog onAdd={add} cartQty={cartQty} offers={offersApi.data} priceMode={cart.priceMode} reloadKey={reloadKey} />
      </div>

      {/* action bar */}
      <footer className="flex h-16 shrink-0 items-center gap-2 overflow-x-auto border-t border-slate-200 bg-white px-3 [scrollbar-width:none] dark:border-slate-800 dark:bg-slate-900 sm:px-[18px]">
        <button type="button" className={cls(act, 'border-rose-300/70 bg-white text-rose-600 hover:bg-rose-50 dark:border-rose-900/70 dark:bg-slate-900 dark:text-rose-400 dark:hover:bg-rose-900/20')} disabled={empty && !cart.customer} onClick={clearCart}><X className="h-[15px] w-[15px]" /> Cancel <Kbd>Esc</Kbd></button>
        <span className="mx-1 h-[30px] w-px shrink-0 bg-slate-200 dark:bg-slate-700" />
        <button type="button" className={plain} disabled={empty} onClick={hold}><Pause className="h-[15px] w-[15px]" /> Hold <Kbd>F4</Kbd></button>
        <button type="button" className={plain} disabled={empty || Boolean(cart.exchange)} onClick={() => setQuoteOpen(true)}><FileText className="h-[15px] w-[15px]" /> Quotation</button>
        <button type="button" className={plain} disabled={empty} onClick={() => openPay('credit')}><BookOpen className="h-[15px] w-[15px]" /> Credit sale <Kbd>F6</Kbd></button>
        {canDo('sales.return') && <Link to="/sales-return" className={plain} title="Sales return"><Undo2 className="h-[15px] w-[15px]" /> Return</Link>}
        <div className="min-w-2 flex-1" />
        <button type="button" className={cls(act, 'h-[46px] border-0 bg-emerald-600 px-[18px] text-white hover:bg-emerald-700')} disabled={empty || busy} onClick={quickCash}><Banknote className="h-[15px] w-[15px]" /> Cash <Kbd light>F9</Kbd></button>
        <button type="button" className={cls(act, 'h-[46px] border-0 bg-gradient-to-br from-[#1a7cee] to-[#0b5cc0] px-[22px] text-white hover:brightness-110')} disabled={empty} onClick={() => openPay('pay')}>
          <Printer className="h-[15px] w-[15px]" /> Pay &amp; Print {tk(cart.exchange && t.leftover > 0 ? 0 : t.net)} <Kbd light>F10</Kbd>
        </button>
      </footer>

      {/* phones / portrait tablets: cart sheet */}
      <button type="button" onClick={() => setSheet(true)} className="fixed bottom-20 right-4 z-30 flex items-center gap-2 rounded-2xl bg-ocean-600 px-5 py-3.5 font-bold text-white shadow-pop lg:hidden">
        <ShoppingCart className="h-5 w-5" /> {num(t.qty)} · {tk(t.net)} <ChevronUp className="h-4 w-4" />
      </button>
      <div className={cls('fixed inset-0 z-40 bg-slate-900/40 transition-opacity duration-300 lg:hidden', sheet ? 'bp-modal opacity-100' : 'pointer-events-none opacity-0')} onClick={() => setSheet(false)} />
      <div className={cls('fixed inset-x-0 bottom-0 z-40 flex h-[88vh] flex-col overflow-hidden rounded-t-3xl bg-slate-50 p-2 shadow-2xl transition-transform duration-300 ease-in-out dark:bg-slate-950 lg:hidden', sheet ? 'translate-y-0' : 'translate-y-full')}>
        <div className="flex items-center justify-between px-2 pb-2"><b>Cart</b><button type="button" aria-label="Close cart" onClick={() => setSheet(false)}><X className="h-5 w-5" /></button></div>
        {sheet && <div className="flex min-h-0 flex-1 flex-col">{cartCard}</div>}
        <div className="grid grid-cols-2 gap-2 pt-2">
          <button type="button" className="btn-secondary h-12" disabled={empty} onClick={() => { setSheet(false); openPay('credit'); }}><BookOpen className="h-4 w-4" /> Credit</button>
          <button type="button" className="btn-primary h-12" disabled={empty} onClick={() => { setSheet(false); openPay('pay'); }}><Printer className="h-4 w-4" /> Pay {tk(t.net)}</button>
        </div>
      </div>

      <SerialPicker ask={serialAsk} onDone={() => setSerialAsk(null)} />
      <PaymentModal open={Boolean(payMode)} mode={payMode} onClose={() => setPayMode(null)} t={t} cart={cart} accList={accList}
        payments={payments} setPayments={setPayments} oldDue={oldDue} setOldDue={setOldDue} dueDate={dueDate} setDueDate={setDueDate} busy={busy} onComplete={complete}
        sendSms={sendSms} setSendSms={setSendSms} print={print} setPrint={setPrint} onNote={(v) => dispatch({ type: 'field', key: 'note', value: v })} settings={settings} />

      <RecentDrawer open={Boolean(drawer)} initialTab={drawer || 'sales'} onClose={() => setDrawer(null)} onPrintSale={printOld} onRetrieve={retrieve}
        onPrintQuotation={printQuotation} shift={shiftOn} heldCount={held.data?.length || 0} quoteReload={quoteKey} />

      <Modal open={!!invView} onClose={() => setInvView(null)} title={`Invoice ${invView?.invoice_no || ''}`} size="sm"
        footer={invView && <>
          {invView.status === 'completed' && !invView.exchange_return_id && String(invView.sale_date).slice(0, 10) === todayStr()
            && <button type="button" className="btn-secondary mr-auto !text-rose-600" onClick={() => setInvCancel(invView)}>Cancel invoice</button>}
          <Link to={`/sales?q=${encodeURIComponent(invView.invoice_no)}`} className="btn-secondary">Open in Sales</Link>
          <button type="button" className="btn-primary" onClick={() => { setPrintSale(invView); printNode(); }}>Print</button>
        </>}>
        {invView?.status === 'cancelled' && <p className="mb-3 rounded-xl bg-slate-100 px-3 py-2 text-sm text-slate-600 dark:bg-slate-800 dark:text-slate-300">Cancelled: {invView.cancel_reason}</p>}
        <div className="flex justify-center rounded-xl bg-slate-100 p-3 dark:bg-slate-800"><div className="bg-white shadow"><Receipt sale={invView} /></div></div>
        {invView?.returns?.length > 0 && <p className="mt-3 text-sm text-amber-600">Returns: {invView.returns.map((x) => `${x.return_no} (${tk(x.total_amount)})`).join(', ')}</p>}
        {invView && <div className="mt-3"><p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">Send receipt</p><ShareReceipt sale={invView} compact /></div>}
      </Modal>
      <CancelInvoiceModal sale={invCancel} onClose={() => setInvCancel(null)} onDone={(d) => { setInvCancel(null); setInvView(d); }} />

      {shiftDialog === 'open' && <OpenShift onClose={() => setShiftDialog(null)} onDone={shift.reload} />}
      {shiftDialog === 'close' && shiftOn && <CloseShift session={shiftOn} onClose={() => setShiftDialog(null)} onDone={() => { setShiftDialog(null); shift.reload(); }} />}
      <QuickExpense open={expOpen} onClose={() => setExpOpen(false)} onSaved={() => { accounts.reload(); shift.reload(); }} />
      <QuotationModal open={quoteOpen} onClose={() => setQuoteOpen(false)} total={t.grand} customer={cart.customer} onSave={saveQuote} />

      {pointsCustomer && <CustomerPoints customer={pointsCustomer} onClose={() => setPointsCustomer(null)} />}
      <PartyForm type="customer" quick open={Boolean(quickAdd)} initialName={quickAdd?.query} onClose={() => setQuickAdd(null)} onSaved={(c) => dispatch({ type: 'field', key: 'customer', value: c })} />

      <Modal open={!!done} onClose={() => setDone(null)} title={`Invoice ${done?.invoice_no || ''} completed`} size="sm"
        footer={<><button type="button" className="btn-secondary" onClick={() => setDone(null)}>New sale</button><button type="button" className="btn-primary" onClick={() => { setPrintSale(done); setDone(null); printNode(); }}><Printer className="h-4 w-4" /> Print receipt</button></>}>
        {done && (
          <div className="space-y-1 text-sm">
            <div className="flex justify-between"><span>Total</span><b>{tk(done.grand_total)}</b></div>
            <div className="flex justify-between"><span>Paid</span><b>{tk(done.paid_amount)}</b></div>
            {done.change_amount > 0 && <div className="flex justify-between text-emerald-600"><span>Change</span><b>{tk(done.change_amount)}</b></div>}
            {done.due_amount > 0 && <div className="flex justify-between text-rose-600"><span>Due</span><b>{tk(done.due_amount)}</b></div>}
            {done.points_earned > 0 && <div className="flex justify-between text-violet-600"><span>Points earned</span><b>+{done.points_earned}</b></div>}
            {done.offer_discount > 0 && <div className="flex justify-between text-emerald-600"><span>Saved with offers</span><b>{tk(done.offer_discount)}</b></div>}
            {done.exchange_leftover > 0 && <div className="flex justify-between text-amber-600"><span>{done.exchange?.cash_refund > 0 ? 'Cash back' : 'Kept as credit'}</span><b>{tk(done.exchange_leftover)}</b></div>}
            <div className="pt-3"><p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">Send receipt</p><ShareReceipt sale={done} /></div>
          </div>
        )}
      </Modal>

      <ApprovalModal state={approval} busy={busy} onClose={() => setApproval(null)} onApprove={(pin) => complete(approval.print, approval.override, pin)} />

      <ExchangeModal open={exOpen} onClose={() => setExOpen(false)}
        onPick={async (ex, customer) => {
          if (cart.items.length && !cart.exchange && !(await confirmDialog({ title: 'Start an exchange?', message: 'The current cart stays and becomes the new items.', confirmText: 'Start exchange' }))) return;
          dispatch({ type: 'field', key: 'exchange', value: ex });
          if (customer && !cart.customer) dispatch({ type: 'field', key: 'customer', value: customer });
          setExOpen(false); setPayments([]);
          toast.success(`Returning ${ex.items.length} item(s) worth ${tk(ex.credit)} — now add the new items`);
        }} />

      <div className="print-area hidden print:block"><Receipt sale={printSale} /></div>
    </div>
  );
}

/** Manager approval: the cashier went over the discount limit or below cost — the security PIN lets it through. */
function ApprovalModal({ state, busy, onClose, onApprove }) {
  const [pin, setPin] = useState('');
  useEffect(() => { if (state) setPin(''); }, [state]);
  return (
    <Modal open={Boolean(state)} onClose={onClose} title="Manager approval needed" size="sm"
      footer={<><button type="button" className="btn-secondary" onClick={onClose}>Back to the bill</button>
        <button type="button" className="btn-primary" disabled={busy || pin.length < 4} onClick={() => onApprove(pin)}>Approve &amp; complete</button></>}>
      <div className="space-y-3 text-sm">
        <ul className="list-disc space-y-1 pl-5 text-amber-700 dark:text-amber-300">{(state?.reasons || []).map((r) => <li key={r}>{r.charAt(0).toUpperCase() + r.slice(1)}</li>)}</ul>
        <p className="text-slate-500">A manager or the owner types the shop's security PIN to allow it. It is written in the activity log.</p>
        <input className="input text-center text-lg tracking-[.4em]" type="password" inputMode="numeric" autoComplete="off" autoFocus maxLength={8} placeholder="PIN"
          value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} onKeyDown={(e) => { if (e.key === 'Enter' && pin.length >= 4) onApprove(pin); }} aria-label="Security PIN" />
      </div>
    </Modal>
  );
}

/** POS uses the walk-in customer (Cash) when no named customer is selected. */
function CustomerBox({ customer, onChange, onAdd, loyalty, onPoints }) {
  const named = customer && !customer.is_walk_in ? customer : null;
  return (
    <div className="relative">
      <div className={cls('[&_.input]:h-11 [&_.input]:rounded-xl [&_.input]:text-[13.5px]', named && (loyalty ? '[&_button.input]:pr-28' : '[&_button.input]:pr-11'))}>
        <PartyPicker type="customer" value={named} onChange={onChange} placeholder="Cash sale or search customer"
          allowClear={false} cashOption onAddCustomer={onAdd}
          customerActions={named && <>
            {loyalty && (
              <button type="button" aria-label={`View loyalty points for ${named.name}`} title="View customer points"
                onClick={() => onPoints(named)}
                className="absolute right-11 top-1/2 inline-flex h-7 max-w-[4.4rem] -translate-y-1/2 items-center gap-1 rounded-lg border border-violet-200 bg-violet-50 px-1.5 text-[11px] font-bold text-violet-700 transition hover:border-violet-400 hover:bg-violet-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-500 dark:border-violet-700 dark:bg-violet-950 dark:text-violet-200 dark:hover:bg-violet-900">
                <Gift aria-hidden="true" className="h-3 w-3 shrink-0" /><span className="truncate tabular-nums">{num(named.loyalty_points || 0)} pts</span>
              </button>
            )}
            <button type="button" aria-label="Remove customer" title="Back to Cash" onClick={() => onChange(null)}
              className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-900/30">
              <X className="h-3.5 w-3.5" />
            </button>
          </>}
          renderCustomer={(party) => (
            <>
              <span className="min-w-0 flex-1">
                <b className="block truncate leading-tight">{party.name}</b>
                <span className="block truncate text-[11.5px] text-slate-500 dark:text-slate-400">{[party.phone, party.area].filter(Boolean).join(' · ')}</span>
              </span>
              {n(party.balance) > 0 && <span className="shrink-0 text-[11px] font-bold text-rose-600 dark:text-rose-300">Due {tk(party.balance)}</span>}
            </>
          )} />
      </div>
    </div>
  );
}

function CustomerPoints({ customer, onClose }) {
  const { data, loading, error, reload } = useApi(`/customers/${customer.id}`);
  const history = data?.loyalty_history || [];
  return (
    <Modal open onClose={onClose} title="Customer loyalty points" size="md">
      <div className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-3 rounded-xl border border-violet-200 bg-violet-50 p-3 dark:border-violet-800 dark:bg-violet-950/50">
          <div className="min-w-0">
            <p className="break-words font-bold">{data?.name || customer.name}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">Available points</p>
          </div>
          <b className="shrink-0 text-xl tabular-nums text-violet-700 dark:text-violet-200">{num(data?.loyalty_points ?? customer.loyalty_points ?? 0)} pts</b>
        </div>
        {error ? <p role="alert" className="text-sm text-rose-600">Could not load points history. <button type="button" className="underline" onClick={reload}>Retry</button></p>
          : loading ? <p role="status" className="text-sm text-slate-500">Loading points history…</p>
          : history.length === 0 ? <p className="text-sm text-slate-500">No points activity yet.</p>
          : <ul className="max-h-80 divide-y divide-slate-200 overflow-auto dark:divide-slate-800">
            {history.map((row) => (
              <li key={row.id} className="flex items-start justify-between gap-3 py-2.5 text-sm">
                <div className="min-w-0">
                  <p className="font-semibold capitalize">{String(row.type).replaceAll('_', ' ')}</p>
                  {row.note && <p className="break-words text-xs text-slate-500">{row.note}</p>}
                  {row.created_at && <p className="text-xs text-slate-500">{fmtDateTime(row.created_at)}</p>}
                </div>
                <b className={cls('shrink-0 tabular-nums', Number(row.points) < 0 ? 'text-rose-600' : 'text-emerald-600')}>
                  {Number(row.points) > 0 ? '+' : ''}{num(row.points)} pts
                </b>
              </li>
            ))}
          </ul>}
      </div>
    </Modal>
  );
}
