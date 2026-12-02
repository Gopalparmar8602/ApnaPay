let scriptPromise = null;

/**
 * Dynamically load Razorpay Checkout SDK (https://checkout.razorpay.com/v1/checkout.js)
 */
export function loadRazorpayScript() {
  if (typeof window !== 'undefined' && typeof window.Razorpay === 'function') {
    return Promise.resolve(true);
  }
  if (scriptPromise) return scriptPromise;

  scriptPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector('script[src*="checkout.razorpay.com/v1/checkout.js"]');
    if (existing) {
      if (typeof window.Razorpay === 'function') {
        resolve(true);
        return;
      }
      existing.addEventListener('load', () => resolve(true), { once: true });
      existing.addEventListener('error', () => {
        scriptPromise = null;
        reject(new Error('Failed to load Razorpay Checkout SDK. Check your internet connection.'));
      }, { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => {
      if (typeof window.Razorpay === 'function') {
        resolve(true);
      } else {
        scriptPromise = null;
        reject(new Error('Razorpay Checkout SDK initialized improperly.'));
      }
    };
    script.onerror = () => {
      scriptPromise = null;
      reject(new Error('Unable to load Razorpay Checkout. Please verify your network connection.'));
    };
    document.body.appendChild(script);
  });

  return scriptPromise;
}

/**
 * Open Razorpay Checkout Modal and return a Promise resolving with payment verification fields
 */
export async function openRazorpayCheckout({
  keyId,
  orderId,
  amountPaise,
  currency = 'INR',
  name = 'ApnaPay',
  description = 'ApnaPay Payment',
  prefill = {},
  notes = {}
}) {
  await loadRazorpayScript();

  if (!keyId || !orderId) {
    throw new Error('Invalid Razorpay order configuration.');
  }

  return new Promise((resolve, reject) => {
    let settled = false;

    const options = {
      key: keyId,
      amount: amountPaise,
      currency,
      name,
      description,
      order_id: orderId,
      prefill: {
        name: prefill?.name || '',
        email: prefill?.email || '',
        contact: prefill?.contact || prefill?.phone || ''
      },
      notes,
      theme: {
        color: '#00A8FF',
        backdrop_color: 'rgba(5, 13, 27, 0.85)'
      },
      modal: {
        ondismiss: () => {
          if (!settled) {
            settled = true;
            const err = new Error('Razorpay payment window was closed before completing payment.');
            err.cancelled = true;
            reject(err);
          }
        }
      },
      handler: (response) => {
        if (!settled) {
          settled = true;
          resolve({
            razorpay_order_id: response.razorpay_order_id,
            razorpay_payment_id: response.razorpay_payment_id,
            razorpay_signature: response.razorpay_signature
          });
        }
      }
    };

    const rzp = new window.Razorpay(options);
    rzp.on('payment.failed', (resp) => {
      if (!settled) {
        settled = true;
        const msg = resp?.error?.description || resp?.error?.reason || 'Razorpay payment failed.';
        const err = new Error(msg);
        err.failed = true;
        err.details = resp?.error;
        reject(err);
      }
    });

    rzp.open();
  });
}

export default openRazorpayCheckout;
