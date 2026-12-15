'use strict';

const PERIOD = 30 * 86_400_000;

function paidGiftProgress(payments, subscriptionId, subscriptionStart, now) {
 const paid = payments.filter(row => row.status === 'paid' && row.currency === 'RUB' && Number(row.amount) > 0);
 return receiptProgress(paid, subscriptionId, subscriptionStart, now);
}

function receiptProgress(payments, subscriptionId, subscriptionStart, now) {
 const receipts = new Map();
 if (subscriptionId && Number.isFinite(subscriptionStart)) {
  for (const row of payments) {
   const paidAt = Date.parse(row.paid_at);
   const id = row.prodamus_payment_id;
   if (row.product_id !== 'noya:' + subscriptionId ||
       typeof id !== 'string' || !id.trim() || !Number.isFinite(paidAt) ||
       paidAt < subscriptionStart || paidAt > now) continue;
   if (!receipts.has(id)) receipts.set(id, paidAt);
  }
 }

 let start = null;
 let end = null;
 let paidMonths = 0;
 for (const paidAt of [...receipts.values()].sort((a, b) => a - b)) {
  if (end === null || paidAt > end) {
   start = paidAt;
   end = paidAt;
   paidMonths = 0;
  }
  paidMonths++;
  end += PERIOD;
 }

 const unlockedMonths = end > now
  ? Math.min(12, paidMonths - 1, Math.floor((now - start) / PERIOD))
  : 0;
 const next = unlockedMonths + 1;
 const nextUnlockAt = next <= 12 && paidMonths > next && end > now
  ? new Date(start + next * PERIOD).toISOString()
  : null;
 return {paidMonths, unlockedMonths, nextUnlockAt};
}

// The service role can read the verified view, not raw amounts or currency.
// The view enforces paid RUB club receipts with a positive amount and a provider ID.
async function confirmedGiftProgress(read, studentId, subscriptionId, subscriptionStart, now) {
 const path = 'noya_confirmed_club_payments_v?select=student_id,prodamus_payment_id,paid_at,product_id'
  +'&student_id=eq.'+encodeURIComponent(studentId)
  +'&product_id=eq.'+encodeURIComponent('noya:'+subscriptionId)
  +'&order=paid_at.asc,id.asc&limit=1000';
 const rows = await read(path);
 if (!Array.isArray(rows) || rows.length >= 1000 || rows.some(row => row?.student_id !== studentId)) {
  throw Object.assign(new Error('Payment history unavailable'), {status:502});
 }
 return receiptProgress(rows, subscriptionId, subscriptionStart, now);
}

module.exports = {paidGiftProgress, confirmedGiftProgress};
