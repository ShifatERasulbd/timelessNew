import React, { Suspense, lazy, useEffect } from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Navigate, Outlet, Route, Routes, useNavigate, useSearchParams } from 'react-router-dom';
import { Toaster } from 'sonner';

import PageSkeleton from './frontend/components/PageSkeleton.jsx';
import FrontendLayout from './frontend/layouts/FrontendLayout.jsx';
import { readPendingOrder } from './frontend/customizer/pendingOrder';
import { startCheckoutNow } from './utils/cart';

const HomePage = lazy(() => import('./frontend/pages/HomePage.jsx'));
const ShopPage = lazy(() => import('./frontend/pages/ShopPage.jsx'));
const SingleProductPage = lazy(() => import('./frontend/pages/singleProduct.jsx'));
const CartPage = lazy(() => import('./frontend/pages/CartPage.jsx'));
const CheckoutPage = lazy(() => import('./frontend/pages/CheckoutPage.jsx'));
const OrderConfirmationPage = lazy(() => import('./frontend/pages/OrderConfirmationPage.jsx'));
const AboutPage = lazy(() => import('./frontend/pages/about.jsx'));
const ContactPage = lazy(() => import('./frontend/pages/contact.jsx'));
const AuthPage = lazy(() => import('./frontend/pages/Auth.jsx'));
const ForgotPasswordPage = lazy(() => import('./frontend/pages/ForgotPasswordPage.jsx'));
const ResetPasswordPage = lazy(() => import('./frontend/pages/ResetPasswordPage.jsx'));

// Customer account (dashboard)
const AccountLayout = lazy(() => import('./frontend/pages/account/AccountLayout.jsx'));
const AccountDashboard = lazy(() => import('./frontend/pages/account/AccountDashboard.jsx'));
const AccountOrders = lazy(() => import('./frontend/pages/account/AccountOrders.jsx'));
const AccountOrderDetail = lazy(() => import('./frontend/pages/account/AccountOrderDetail.jsx'));
const AccountAddresses = lazy(() => import('./frontend/pages/account/AccountAddresses.jsx'));
const AccountDetails = lazy(() => import('./frontend/pages/account/AccountDetails.jsx'));
const AccountDesigns = lazy(() => import('./frontend/pages/account/AccountDesigns.jsx'));

// Mockup preview of a personalized design (the personalizer itself is on each product's page)
const PersonalizerMockupPreview = lazy(() => import('./frontend/mockup/mockup-preview.jsx'));

function withPageFallback(Component) {
    return (
        <Suspense fallback={<PageSkeleton />}>
            <Component />
        </Suspense>
    );
}

// The personalizer only runs on the product page (…#customize opens it). Old links to the
// standalone editor (/personalizer/features?product=<slug>) go to that product's personalizer,
// or to the shop.
function PersonalizerRedirect() {
    const [searchParams] = useSearchParams();
    const productSlug = searchParams.get('product');
    return (
        <Navigate
            to={productSlug ? `/singleProduct/${encodeURIComponent(productSlug)}#customize` : '/shop'}
            replace
        />
    );
}

// Personalized products are bought through the store checkout. The personalizer's old order
// page sends the last saved design there (or, without one, to the checkout as it is).
function PersonalizerCheckoutRedirect() {
    const navigate = useNavigate();
    useEffect(() => {
        const item = readPendingOrder()?.cartItem;
        if (item) startCheckoutNow([item]);
        navigate('/checkout', { replace: true });
    }, [navigate]);
    return null;
}

// The personalizer pages report saves and errors as toasts. The storefront has no global toast
// container (the product page's customizer section mounts its own), so these pages bring one.
function PersonalizerPages() {
    return (
        <>
            <Outlet />
            <Toaster position="top-right" richColors />
        </>
    );
}

function AppRouter() {
    return (
        <BrowserRouter>
            <Routes>
                <Route path="/" element={<FrontendLayout />}>
                    <Route index element={withPageFallback(HomePage)} />
                    <Route path="shop" element={withPageFallback(ShopPage)} />
                    <Route path="singleProduct" element={withPageFallback(SingleProductPage)} />
                    <Route path="singleProduct/:productSlug" element={withPageFallback(SingleProductPage)} />
                    <Route path="cart" element={withPageFallback(CartPage)} />
                    <Route path="checkout" element={withPageFallback(CheckoutPage)} />
                    <Route path="order-confirmation" element={withPageFallback(OrderConfirmationPage)} />
                    <Route path="about" element={withPageFallback(AboutPage)} />
                    <Route path="contact" element={withPageFallback(ContactPage)} />
                    <Route path="login" element={withPageFallback(AuthPage)} />
                    <Route path="register" element={withPageFallback(AuthPage)} />
                    <Route path="forgot-password" element={withPageFallback(ForgotPasswordPage)} />
                    <Route path="reset-password/:token" element={withPageFallback(ResetPasswordPage)} />
                    <Route path="account" element={withPageFallback(AccountLayout)}>
                        {/* AccountLayout wraps its <Outlet /> in Suspense, so these need no fallback of their own. */}
                        <Route index element={<AccountDashboard />} />
                        <Route path="orders" element={<AccountOrders />} />
                        <Route path="orders/:orderNumber" element={<AccountOrderDetail />} />
                        <Route path="addresses" element={<AccountAddresses />} />
                        <Route path="designs" element={<AccountDesigns />} />
                        <Route path="details" element={<AccountDetails />} />
                        <Route path="*" element={<Navigate to="/account" replace />} />
                    </Route>
                    <Route path="personalizer" element={<PersonalizerPages />}>
                        <Route index element={<PersonalizerRedirect />} />
                        <Route path="features" element={<PersonalizerRedirect />} />
                        <Route path="confirm-order" element={<PersonalizerCheckoutRedirect />} />
                        <Route path="mockup-preview" element={withPageFallback(PersonalizerMockupPreview)} />
                    </Route>
                    {/* Category pages at the site root (/best-sellers, /shop/top). Static routes above
                        rank higher, so a category slug like "about" still opens its own page. */}
                    <Route path=":categorySlug/:subCategorySlug?/:grandChildSlug?" element={withPageFallback(ShopPage)} />
                </Route>
                <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
        </BrowserRouter>
    );
}

const rootElement = document.getElementById('app');

if (rootElement) {
    ReactDOM.createRoot(rootElement).render(
        React.createElement(
            React.StrictMode,
            null,
            React.createElement(AppRouter)
        )
    );
}