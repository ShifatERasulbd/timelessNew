/** sessionStorage key holding the last placed order (server response) for the confirmation page. */
export const ORDER_STORAGE_KEY = 'timeless_last_order';

async function ensureCsrfCookie() {
    await fetch('/sanctum/csrf-cookie', {
        credentials: 'include',
        headers: {
            Accept: 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
        },
    });
}

async function requestJson(url, options = {}) {
    // Spread options first so the merged headers below are not replaced by options.headers.
    const response = await fetch(url, {
        credentials: 'include',
        ...options,
        headers: {
            Accept: 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
            ...(options.headers || {}),
        },
    });

    const contentType = response.headers.get('content-type') || '';
    const payload = contentType.includes('application/json') ? await response.json() : null;

    if (!response.ok) {
        const message = payload?.message || 'Request failed';
        const error = new Error(message);
        error.status = response.status;
        error.payload = payload;
        throw error;
    }

    return payload;
}

/** Whether card payments are set up, and Stripe's publishable key for the checkout page. */
export async function getPaymentConfig() {
    return requestJson('/api/payments/config');
}

/**
 * Creates the order (pending, unpaid) and starts its card payment.
 *
 * @returns {Promise<{order: object, payment: {client_secret: string}}>}
 */
export async function createOrder(payload) {
    await ensureCsrfCookie();

    const response = await requestJson('/api/orders', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'X-XSRF-TOKEN': readXsrfTokenFromCookie(),
        },
        body: JSON.stringify(payload),
    });

    if (!response?.data || !response?.payment?.client_secret) {
        throw new Error(response?.message || 'Order could not be placed. Please try again.');
    }

    return { order: response.data, payment: response.payment };
}

/**
 * After Stripe confirmed the card payment: the server checks it with Stripe and returns the paid
 * order. `billing` (the checkout form) replaces the order's details in case they were corrected.
 */
export async function confirmOrderPayment(orderNumber, paymentIntentId, billing = {}) {
    await ensureCsrfCookie();

    const response = await requestJson(`/api/orders/${encodeURIComponent(orderNumber)}/payment`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'X-XSRF-TOKEN': readXsrfTokenFromCookie(),
        },
        body: JSON.stringify({ ...billing, payment_intent_id: paymentIntentId }),
    });

    if (!response?.data) {
        throw new Error(response?.message || 'We couldn\'t confirm your payment.');
    }

    return response.data;
}

// Laravel's CSRF middleware requires this header (decrypted against the XSRF-TOKEN cookie) on mutating requests.
function readXsrfTokenFromCookie() {
    const match = document.cookie.match(/(?:^|; )XSRF-TOKEN=([^;]*)/);
    return match ? decodeURIComponent(match[1]) : '';
}
