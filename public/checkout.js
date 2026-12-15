(() => {
  const form = document.getElementById('pay-form');
  const amountInput = document.getElementById('amount');
  const button = document.getElementById('pay-button');
  const message = document.getElementById('message');

  function show(text, kind) {
    message.textContent = text;
    message.className = kind || '';
  }

  function setBusy(busy) {
    button.disabled = busy;
    button.textContent = busy ? 'Please wait…' : 'Pay now';
  }

  async function postJson(url, body) {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const fieldErrors = data.fields ? Object.values(data.fields).flat().join(' ') : '';
      throw new Error(fieldErrors || data.error || `Request failed (${response.status})`);
    }
    return data;
  }

  async function verify(result) {
    show('Verifying payment…');
    try {
      const data = await postJson('/api/verify-payment', {
        razorpay_payment_id: result.razorpay_payment_id,
        razorpay_order_id: result.razorpay_order_id,
        razorpay_signature: result.razorpay_signature
      });
      show(`Payment successful. Payment ID: ${data.payment_id}`, 'success');
    } catch (error) {
      show(`We couldn't verify this payment: ${error.message}. If money was deducted, contact us with your payment ID ${result.razorpay_payment_id}.`, 'error');
    } finally {
      setBusy(false);
    }
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();

    if (typeof window.Razorpay !== 'function') {
      show('The payment window failed to load. Check your connection and refresh the page.', 'error');
      return;
    }

    const rupees = Number(amountInput.value);
    const paise = Math.round(rupees * 100);
    if (!Number.isFinite(rupees) || paise < 100) {
      show('Enter an amount of at least ₹1.', 'error');
      return;
    }

    setBusy(true);
    show('');

    let order;
    try {
      order = await postJson('/api/create-order', { amount: paise, currency: 'INR' });
    } catch (error) {
      show(`Couldn't start the payment: ${error.message}`, 'error');
      setBusy(false);
      return;
    }

    const checkout = new window.Razorpay({
      key: order.key_id,
      order_id: order.order_id,
      amount: order.amount,
      currency: order.currency,
      name: 'Payment',
      description: 'One-time payment',
      handler: verify,
      modal: {
        ondismiss: () => {
          show('Payment cancelled.', 'error');
          setBusy(false);
        }
      }
    });

    checkout.on('payment.failed', (response) => {
      const reason = response.error && (response.error.description || response.error.reason);
      show(`Payment failed${reason ? `: ${reason}` : '.'} You can try again.`, 'error');
      setBusy(false);
    });

    checkout.open();
  });
})();
