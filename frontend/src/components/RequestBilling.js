import React, { useState } from 'react';
import { Alert, Box, Button, Chip, Divider, IconButton, TextField, Typography } from '@mui/material';
import { Add, DeleteOutline } from '@mui/icons-material';
import { billingAPI } from '../services/api';

const money = (paise) => `₹${(paise / 100).toFixed(2)}`;
const toPaise = (value) => {
  if (!/^\d+(\.\d{1,2})?$/.test(value)) return NaN;
  const [rupees, fraction = ''] = value.split('.');
  return Number(rupees) * 100 + Number(fraction.padEnd(2, '0'));
};
const loadCheckout = () => new Promise((resolve, reject) => {
  if (window.Razorpay) return resolve();
  const script = document.createElement('script');
  script.src = 'https://checkout.razorpay.com/v1/checkout.js';
  script.onload = resolve;
  script.onerror = () => reject(new Error('Could not load the payment checkout'));
  document.body.appendChild(script);
});

export default function RequestBilling({ bill, request, isMechanic, refresh }) {
  const [items, setItems] = useState([{ description: '', quantity: '1', price: '' }]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const updateItem = (index, field, value) => setItems((old) => old.map((item, i) => i === index ? { ...item, [field]: value } : item));
  const run = async (fn) => {
    setBusy(true); setError(''); setNotice('');
    try { await fn(); await refresh(); } catch (err) { setError(err.response?.data?.message || err.message || 'Unable to update billing'); }
    finally { setBusy(false); }
  };
  if (!bill) return <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>Preparing billing details…</Typography>;
  const sendQuote = () => run(async () => {
    const lines = items.map((item) => ({ description: item.description, quantity: Number(item.quantity), unitAmount: toPaise(item.price) }));
    if (lines.some((item) => !item.description.trim() || !Number.isSafeInteger(item.quantity) || item.quantity < 1 || !Number.isSafeInteger(item.unitAmount) || item.unitAmount < 1)) throw new Error('Enter a description, whole quantity and valid price for each item.');
    await billingAPI.quote(bill._id, lines);
    setNotice('Quote sent to the customer.');
  });
  const pay = () => run(async () => {
    await loadCheckout();
    const { data: { data: order } } = await billingAPI.order(bill._id);
    await new Promise((resolve, reject) => {
      let finished = false;
      const checkout = new window.Razorpay({
        key: order.keyId, amount: order.amount, currency: order.currency, order_id: order.orderId,
        name: 'RoadResQ', description: 'Roadside service',
        handler: async (response) => {
          finished = true;
          try { await billingAPI.verify(bill._id, response); setNotice('Payment verified.'); resolve(); }
          catch (err) { reject(err); }
        },
        modal: { ondismiss: () => { if (!finished) reject(new Error('Checkout closed. If you paid, refresh later for confirmation.')); } },
      });
      checkout.on('payment.failed', () => {
        if (!finished) { finished = true; reject(new Error('Payment failed. You can try again.')); }
      });
      checkout.open();
    });
  });
  return <Box sx={{ mt: 2, p: 2, border: 1, borderColor: 'divider', borderRadius: 2 }}>
    <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1, alignItems: 'center' }}>
      <Typography variant="subtitle1" fontWeight="bold">Service bill</Typography>
      <Chip size="small" label={bill.status === 'draft' ? 'Awaiting quote' : bill.status} color={bill.status === 'paid' ? 'success' : 'default'} />
    </Box>
    {error && <Alert severity="error" sx={{ mt: 1 }}>{error}</Alert>}
    {notice && <Alert severity="success" sx={{ mt: 1 }}>{notice}</Alert>}
    {bill.items?.length > 0 && <Box sx={{ mt: 1 }}>
      {bill.items.map((item, index) => <Box key={index} sx={{ display: 'flex', justifyContent: 'space-between', gap: 2 }}>
        <Typography variant="body2">{item.description} · {item.quantity} × {money(item.unitAmount)}</Typography>
        <Typography variant="body2">{money(item.lineAmount)}</Typography>
      </Box>)}
      <Divider sx={{ my: 1 }} />
      <Box sx={{ display: 'flex', justifyContent: 'space-between' }}><Typography fontWeight="bold">Total</Typography><Typography fontWeight="bold">{money(bill.totalAmount)}</Typography></Box>
      <Typography variant="caption" color="text.secondary">Final amount in INR, including any charges listed above.</Typography>
    </Box>}
    {isMechanic && request.status === 'accepted' && ['draft', 'quoted'].includes(bill.status) && <Box sx={{ mt: 1 }}>
      <Typography variant="body2">Add each service, part or charge as a separate item.</Typography>
      {items.map((item, index) => <Box key={index} sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mt: 1 }}>
        <TextField size="small" label="Description" value={item.description} onChange={(e) => updateItem(index, 'description', e.target.value)} sx={{ flex: '2 1 160px' }} />
        <TextField size="small" label="Qty" type="number" value={item.quantity} onChange={(e) => updateItem(index, 'quantity', e.target.value)} sx={{ width: 80 }} />
        <TextField size="small" label="Price (₹)" value={item.price} onChange={(e) => updateItem(index, 'price', e.target.value)} sx={{ width: 120 }} />
        {items.length > 1 && <IconButton aria-label="Remove item" onClick={() => setItems(items.filter((_, i) => i !== index))}><DeleteOutline /></IconButton>}
      </Box>)}
      <Box sx={{ display: 'flex', gap: 1, mt: 1, flexWrap: 'wrap' }}>
        <Button size="small" startIcon={<Add />} disabled={items.length >= 20 || busy} onClick={() => setItems([...items, { description: '', quantity: '1', price: '' }])}>Add item</Button>
        <Button size="small" variant="contained" disabled={busy} onClick={sendQuote}>Send quote</Button>
      </Box>
    </Box>}
    {!isMechanic && bill.status === 'draft' && <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>The mechanic will send an itemized quote after accepting your request.</Typography>}
    {!isMechanic && bill.status === 'quoted' && <Button variant="contained" sx={{ mt: 1 }} disabled={busy} onClick={() => run(() => billingAPI.approve(bill._id, bill.totalAmount, bill.quotedAt))}>Approve quote</Button>}
    {!isMechanic && bill.status === 'approved' && <Button variant="contained" sx={{ mt: 1 }} disabled={busy} onClick={pay}>Pay {money(bill.totalAmount)}</Button>}
    {!isMechanic && bill.status === 'approved' && bill.razorpayOrderId && <Button sx={{ mt: 1 }} disabled={busy} onClick={() => run(async () => { await billingAPI.reconcile(bill._id); setNotice('Payment verified.'); })}>Check payment status</Button>}
    {bill.status === 'paid' && <Typography variant="body2" color="success.main" sx={{ mt: 1 }}>Payment received. {isMechanic ? 'You can complete the request after providing the service.' : 'Your mechanic can now complete the service.'}</Typography>}
    {isMechanic && bill.status === 'quoted' && <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>Waiting for the customer to approve the quote.</Typography>}
    {isMechanic && bill.status === 'approved' && <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>Quote approved; waiting for payment.</Typography>}
  </Box>;
}
