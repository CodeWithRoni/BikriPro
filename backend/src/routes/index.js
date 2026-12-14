/**
 * BikriPro REST API — all routes under /api
 * Roles: cashier < manager < admin (authorize(min) allows that role and above)
 */
import express from 'express';
import rateLimit from 'express-rate-limit';
import { authenticate, authorize, need } from '../middleware/auth.js';
import { imageUpload, backupUpload } from '../middleware/upload.js';

import * as auth from '../controllers/auth.controller.js';
import * as products from '../controllers/products.controller.js';
import { customers, suppliers } from '../controllers/parties.controller.js';
import * as sales from '../controllers/sales.controller.js';
import * as purchases from '../controllers/purchases.controller.js';
import * as finance from '../controllers/finance.controller.js';
import * as reports from '../controllers/reports.controller.js';
import * as settings from '../controllers/settings.controller.js';
import * as ops from '../controllers/operations.controller.js';
import * as offers from '../controllers/offers.controller.js';
import * as orders from '../controllers/orders.controller.js';
import * as staff from '../controllers/staff.controller.js';
import * as insights from '../controllers/insights.controller.js';
import * as branches from '../controllers/branches.controller.js';
import * as online from '../controllers/online.controller.js';
import * as accounting from '../controllers/accounting.controller.js';
import * as notes from '../controllers/notes.controller.js';

const r = express.Router();
const A = authorize('admin');
// Permissions (Users -> Role permissions): need('a', 'b') = the user has a or b; admins always pass.

// ---------- Public ----------
r.get('/health', (req, res) => res.json({ ok: true, app: 'BikriPro', time: new Date().toISOString() }));
r.post('/auth/login', rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false }), auth.login);
r.get('/settings/public', settings.publicSettings);
r.post('/cron/birthdays', settings.cronBirthdays); // daily jobs, protected by CRON_SECRET header
r.post('/cron/daily', settings.cronBirthdays);
r.get('/drive/callback', settings.driveCallback); // Google Drive sign-in comes back here
r.get('/public/receipt/:token', rateLimit({ windowMs: 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false }), sales.publicReceipt);

// Everything below requires a valid JWT
r.use(authenticate);

// ---------- Auth & users ----------
r.get('/auth/me', auth.me);
r.post('/auth/change-password', auth.changePassword);

// ---------- Notes & reminders (private to each person) ----------
r.get('/notes', notes.index);
r.post('/notes', notes.save);
r.delete('/notes/:id', notes.remove);
r.get('/users', need('users'), auth.listUsers);
r.post('/users', need('users'), auth.createUser);
r.put('/users/:id', need('users'), auth.updateUser);
r.get('/permissions', need('users'), auth.permissions);
r.put('/permissions/roles', A, auth.saveRolePerms);

// ---------- Catalogue ----------
for (const [path, c] of [['categories', products.categories], ['brands', products.brands]]) {
  r.get(`/${path}`, c.list);
  r.post(`/${path}`, need('products'), c.create);
  r.put(`/${path}/:id`, need('products'), c.update);
  r.delete(`/${path}/:id`, need('products'), c.remove);
}
r.get('/product-attributes', products.attributes.all);
r.post('/product-attributes/:kind', need('products'), products.attributes.create);
r.put('/product-attributes/:kind/:id', need('products'), products.attributes.update);
r.delete('/product-attributes/:kind/:id', need('products'), products.attributes.remove);
r.get('/products', products.list);
r.get('/products/facets', products.facets);
r.get('/products/pos-grid', products.posGrid);
r.get('/products/lookup/:code', products.lookup);
r.get('/products/similar', products.similar);
r.get('/products/serial/:serial', products.serialInfo);
r.get('/products/variants/:vid/serials', products.serials);
r.post('/products/import', need('products'), products.importRows);
r.post('/products/image-preview', need('products'), imageUpload.single('image'), products.imagePreview);
r.get('/products/:id', products.get);
r.post('/products', need('products'), imageUpload.single('image'), products.create);
r.put('/products/:id', need('products'), imageUpload.single('image'), products.update);
r.patch('/products/:id/favorite', products.toggleFavorite);
r.get('/products/:id/insights', products.insights);
r.post('/products/:id/duplicate', need('products'), products.duplicate);
r.post('/products/:id/images', need('products'), imageUpload.single('image'), products.addImage);
r.put('/products/:id/images', need('products'), products.arrangeImages);
r.delete('/products/:id/images/:imageId', need('products'), products.removeImage);
r.delete('/products/:id', need('products'), products.remove);

// ---------- Customers & Suppliers ----------
r.put('/customers/:id/credit-limit', customers.setCreditLimit); // admin only (checked inside)
for (const [path, c, perm, alsoAdd] of [['customers', customers, 'customers', 'pos'], ['suppliers', suppliers, 'suppliers', 'purchase']]) {
  const w = [need(perm, alsoAdd)]; // the till may add a customer, a purchase a supplier
  r.get(`/${path}`, c.list);
  r.get(`/${path}/:id`, c.get);
  r.post(`/${path}`, ...w, c.create);
  r.put(`/${path}/:id`, ...w, c.update);
  r.delete(`/${path}/:id`, need(perm), c.remove);
  r.get(`/${path}/:id/ledger`, c.ledger);
  r.post(`/${path}/:id/adjustments`, need(perm), c.addAdjustment);
  r.delete(`/${path}/:id/adjustments/:adjId`, need(perm), c.removeAdjustment);
}

// ---------- POS / Sales ----------
r.post('/sales', need('pos'), sales.create);
r.get('/sales', sales.list);
r.post('/sales/hold', need('pos'), sales.hold);
r.get('/sales/held', sales.listHeld);
r.get('/sales/held/:id', sales.getHeld);
r.delete('/sales/held/:id', sales.deleteHeld);
r.get('/sales/returns', sales.listReturns);
r.get('/sales/returns/:id', sales.getReturn);
r.post('/sales/returns', need('sales.return'), sales.createReturn);
r.post('/sales/exchange', need('sales.return'), sales.exchange);
r.post('/sales/:id/cancel', need('sales.cancel'), sales.cancel);
r.post('/sales/:id/share', sales.share);
r.post('/sales/:id/sms-receipt', sales.smsReceipt);
r.get('/sales/:id', sales.get);

// ---------- Day closing (cash drawer shifts) ----------
r.get('/cash-sessions/current', ops.currentSession);
r.get('/cash-sessions/last-close/:accountId', ops.lastDrawerClose);
r.post('/cash-sessions/open', ops.openSession);
r.post('/cash-sessions/:id/close', ops.closeSession);
r.get('/cash-sessions', ops.listSessions);
r.get('/cash-sessions/:id', ops.getSession);

// ---------- Offers ----------
r.get('/offers/active', offers.active);
r.get('/offers', need('offers'), offers.list);
r.post('/offers', need('offers'), offers.create);
r.put('/offers/:id', need('offers'), offers.update);
r.patch('/offers/:id/toggle', need('offers'), offers.toggle);
r.delete('/offers/:id', need('offers'), offers.remove);

// ---------- Stock control: damage / lost and stock count ----------
r.get('/stock-adjustments', need('stock'), ops.listAdjustments);
r.post('/stock-adjustments', need('stock'), ops.createAdjustment);
r.get('/stock-counts', need('stock'), ops.listCounts);
r.post('/stock-counts', need('stock'), ops.createCount);
r.get('/stock-counts/:id', need('stock'), ops.getCount);
r.post('/stock-counts/:id/scan', need('stock'), ops.scanCount);
r.put('/stock-counts/:id/items', need('stock'), ops.setCountItem);
r.post('/stock-counts/:id/apply', need('stock'), ops.applyCount);
r.post('/stock-counts/:id/cancel', need('stock'), ops.cancelCount);

// ---------- Purchases ----------
r.get('/purchases', need('purchase'), purchases.list);
r.get('/purchases/recent', purchases.recent);
r.get('/purchases/returns', need('purchase'), purchases.listReturns);
r.post('/purchases/returns', need('purchase'), purchases.createReturn);
r.get('/purchases/:id', need('purchase'), purchases.get);
r.post('/purchases', need('purchase'), purchases.create);

// ---------- Purchase orders ----------
r.get('/purchase-orders/suggestions', need('purchase'), orders.suggestions);
r.post('/purchase-orders/auto-draft', need('purchase'), orders.autoDraft);
r.get('/purchase-orders', need('purchase'), orders.list);
r.post('/purchase-orders', need('purchase'), orders.create);
r.get('/purchase-orders/:id', need('purchase'), orders.get);
r.put('/purchase-orders/:id', need('purchase'), orders.update);
r.post('/purchase-orders/:id/status', need('purchase'), orders.setStatus);
r.post('/purchase-orders/:id/receive', need('purchase'), orders.receive);
r.delete('/purchase-orders/:id', need('purchase'), orders.remove);

// ---------- Payment (to suppliers) & Collection (from customers) ----------
r.get('/payments', need('suppliers'), finance.listPayments);
r.get('/payments/payables', need('suppliers'), finance.payables);
r.post('/payments', need('suppliers'), finance.createPayment);
r.get('/collections', finance.listCollections);
r.get('/collections/receivables', finance.receivables);
r.post('/collections', need('collect'), finance.createCollection);

// ---------- Cash, Bank & MFS ----------
r.get('/accounts', finance.listAccounts);
r.post('/accounts', A, finance.createAccount);
r.put('/accounts/:id', A, finance.updateAccount);
r.get('/accounts/report', need('accounts'), finance.accountsReport);
r.get('/accounts/:id/transactions', need('accounts'), finance.accountStatement);
r.post('/accounts/transfer', need('accounts'), finance.transfer);
r.post('/accounts/:id/entry', need('accounts'), finance.manualEntry);

// ---------- Expenses ----------
r.get('/expense-categories', finance.listExpenseCategories);
r.post('/expense-categories', need('expenses'), finance.createExpenseCategory);
r.put('/expense-categories/:id', need('expenses'), finance.updateExpenseCategory);
r.delete('/expense-categories/:id', need('expenses'), finance.deleteExpenseCategory);
r.get('/expenses', need('expenses'), finance.listExpenses);
r.post('/expenses', need('expenses'), finance.createExpense);

// ---------- Dashboard, Profit, Reports ----------
r.get('/dashboard', reports.dashboard);
r.get('/dashboard/analytics', reports.dashboardAnalytics);
r.get('/reports/profit', need('reports'), reports.profit);
r.get('/reports', need('reports'), reports.reportList);
r.get('/reports/:name', need('reports'), reports.report);

// ---------- Price Manager & Barcode Labels ----------
r.get('/price-manager', need('products'), reports.priceList);
r.put('/price-manager/bulk', need('products'), reports.priceBulk);
r.get('/price-manager/history/:variantId', need('products'), reports.priceHistory);
r.get('/barcode/purchase/:id', reports.barcodeFromPurchase);

// ---------- Smart reports ----------
r.get('/insights/size-colour', need('reports'), insights.sizeColour);
r.get('/insights/dead-stock', need('reports'), insights.deadStock);
r.get('/insights/heatmap', need('reports'), insights.heatmap);
r.get('/insights/compare', need('reports'), insights.compare);

// ---------- Staff ----------
r.get('/staff/options', staff.options);
r.get('/staff', need('staff'), staff.list);
r.post('/staff', need('staff'), staff.create);
r.get('/staff/attendance', need('staff'), staff.attendance);
r.put('/staff/attendance', need('staff'), staff.saveAttendance);
r.put('/staff/:id', need('staff'), staff.update);
r.get('/staff/advances', need('staff'), staff.listAdvances);
r.post('/staff/advances', need('staff'), staff.giveAdvance);
r.get('/staff/salary', need('staff'), staff.salarySheet);
r.post('/staff/salary', need('staff'), staff.paySalary);
r.get('/staff/performance', need('staff'), staff.performance);

// ---------- Online orders ----------
r.get('/online-orders', online.list);
r.get('/online-orders/customer', online.customerHistory);
r.post('/online-orders/settle', need('accounts'), online.settle);
r.post('/online-orders', need('online'), online.create);
r.get('/online-orders/:id', online.get);
r.put('/online-orders/:id', need('online'), online.update);
r.post('/online-orders/:id/status', need('online'), online.setStatus);

// ---------- Accounting, notifications & owner ----------
r.get('/accounting/daybook', need('accounts'), accounting.daybook);
r.get('/accounting/pnl', need('accounts'), accounting.pnl);
r.get('/accounting/balance-sheet', A, accounting.balanceSheet);
r.get('/notifications', accounting.notifications);
r.get('/owner/summary', need('owner'), accounting.ownerSummary);
r.post('/owner/summary-sms', need('owner'), async (req, res, next) => {
  try { const { runOwnerSummary } = await import('../services/cron.service.js'); res.json(await runOwnerSummary({ force: true })); } catch (e) { next(e); }
});

// ---------- Branches & stock transfers ----------
r.get('/branches', branches.list);
r.get('/branches/overview', A, branches.overview);
r.get('/branches/stock', branches.stockByBranch);
r.post('/branches', A, branches.create);
r.put('/branches/:id', A, branches.update);
r.get('/transfers', need('branches'), branches.listTransfers);
r.post('/transfers', need('branches'), branches.send);
r.get('/transfers/:id', need('branches'), branches.getTransfer);
r.post('/transfers/:id/receive', need('branches'), branches.receive);
r.post('/transfers/:id/cancel', need('branches'), branches.cancel);

// ---------- Activity Log ----------
r.get('/activity', need('activity'), reports.activity);

// ---------- Shop Setup / Admin ----------
r.get('/settings', settings.getSettings);
r.put('/settings', need('settings'), settings.updateSettings);
r.post('/settings/logo', need('settings'), imageUpload.single('logo'), settings.uploadLogo);
r.post('/settings/pin', A, settings.setPin);
r.get('/settings/backup/export', A, settings.exportDb);
r.get('/settings/sms/balance', need('settings'), settings.smsBalanceInfo);
r.get('/settings/sms/log', need('settings'), settings.smsLog);
r.get('/settings/database/info', A, settings.databaseInfo);
r.get('/settings/drive', A, settings.driveStatus);
r.put('/settings/drive', A, settings.driveUpdate);
r.put('/settings/drive/keys', A, settings.driveKeys);
r.post('/settings/drive/connect', A, settings.driveConnect);
r.post('/settings/drive/backup', A, settings.driveBackupNow);
r.delete('/settings/drive', A, settings.driveDisconnect);
r.post('/settings/backup/import', A, backupUpload.single('file'), settings.importDb);
r.get('/settings/reset/modules', A, settings.resetModules);
r.post('/settings/reset', A, settings.resetDb);
r.post('/settings/sms/test', need('settings'), settings.testSms);
r.post('/settings/sms/birthdays', need('settings'), settings.runBirthdays);
r.post('/settings/sms/due-reminders', need('customers'), settings.runDueRemindersNow);

export default r;
