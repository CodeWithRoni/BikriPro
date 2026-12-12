import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useSelector } from 'react-redux';
import AppLayout from './components/layout/AppLayout';
import { PageLoader } from './components/ui';
import { canSee, can, NAV } from './components/layout/nav';
import Login from './pages/Login';
import { PausedScreen } from './components/Subscription';
import ShopAddress from './pages/ShopAddress';
import { needsShopAddress } from './api/client';

const ProductSetup = lazy(() => import('./pages/ProductSetup'));
const PublicReceipt = lazy(() => import('./pages/PublicReceipt'));
const CustomerDisplay = lazy(() => import('./pages/CustomerDisplay'));

const pages = {
  '/pos': lazy(() => import('./pages/POS')),
  '/dashboard': lazy(() => import('./pages/Dashboard')),
  '/sales': lazy(() => import('./pages/Sales')),
  '/sales-return': lazy(() => import('./pages/SalesReturn')),
  '/purchase': lazy(() => import('./pages/Purchase')),
  '/purchase-return': lazy(() => import('./pages/PurchaseReturn')),
  '/customers': lazy(() => import('./pages/Customers')),
  '/suppliers': lazy(() => import('./pages/Suppliers')),
  '/payment': lazy(() => import('./pages/Payment')),
  '/collection': lazy(() => import('./pages/Collection')),
  '/accounts': lazy(() => import('./pages/Accounts')),
  '/profit': lazy(() => import('./pages/Profit')),
  '/reports': lazy(() => import('./pages/ReportHub')),
  '/settings': lazy(() => import('./pages/Settings')),
  '/users': lazy(() => import('./pages/Users')),
  '/activity': lazy(() => import('./pages/ActivityLog')),
  '/barcode': lazy(() => import('./pages/BarcodeLabels')),
  '/price-manager': lazy(() => import('./pages/PriceManager')),
  '/products': lazy(() => import('./pages/Products')),
  '/expenses': lazy(() => import('./pages/Expenses')),
  '/day-closing': lazy(() => import('./pages/DayClosing')),
  '/stock-control': lazy(() => import('./pages/StockControl')),
  '/offers': lazy(() => import('./pages/Offers')),
  '/staff': lazy(() => import('./pages/Staff')),
  '/insights': lazy(() => import('./pages/Insights')),
  '/owner': lazy(() => import('./pages/Owner')),
  '/online-orders': lazy(() => import('./pages/OnlineOrders')),
  '/branches': lazy(() => import('./pages/Branches')),
  '/accounting': lazy(() => import('./pages/Accounting')),
};

function RequireAuth({ children }) {
  const token = useSelector((s) => s.auth.token);
  return token ? children : <Navigate to="/login" replace />;
}

export default function App() {
  const user = useSelector((s) => s.auth.user);
  // the first page this person may open (POS for most); someone with no permission at all gets a note
  const home = NAV.find((n) => canSee(user, n))?.to || '/no-access';
  // Desktop / phone app for the multi-shop server: ask which shop first
  if (needsShopAddress()) return <ShopAddress />;
  return (
    <>
    <PausedScreen />
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/r/:token" element={<Suspense fallback={<PageLoader />}><PublicReceipt /></Suspense>} />
      <Route path="/customer-display" element={<Suspense fallback={<PageLoader />}><CustomerDisplay /></Suspense>} />
      <Route element={<RequireAuth><AppLayout /></RequireAuth>}>
        <Route index element={<Navigate to={home} replace />} />
        {NAV.filter((n) => canSee(user, n)).map((n) => {
          const Page = pages[n.to];
          return <Route key={n.to} path={`${n.to}/*`} element={<Suspense fallback={<PageLoader />}><Page /></Suspense>} />;
        })}
        {can(user, 'products') && <Route path="/product-setup" element={<Suspense fallback={<PageLoader />}><ProductSetup /></Suspense>} />}
        <Route path="/no-access" element={<NoAccess />} />
        <Route path="*" element={<Navigate to={home} replace />} />
      </Route>
    </Routes>
    </>
  );
}

function NoAccess() {
  return (
    <div className="mx-auto mt-20 max-w-md text-center">
      <p className="text-lg font-bold">Nothing to open yet</p>
      <p className="mt-1 text-sm text-slate-500">Your account has no permissions. Ask the shop admin to turn on what you need in Users &amp; Permissions.</p>
    </div>
  );
}
