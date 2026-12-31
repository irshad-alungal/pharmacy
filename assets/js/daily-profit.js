const amount = value => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};
const cents = value => Math.round((value + Number.EPSILON) * 100) / 100;

// day_bills_profit returns per-bill ex-GST sales and FIFO cost. Aggregate totals
// first, then compute margin from the totals (weighted), never by averaging bills.
export function aggregateDailyProfit(payload) {
  const bills = Object.values(payload?.bills && typeof payload.bills === 'object' ? payload.bills : {});
  const salesEx = cents(bills.reduce((sum, bill) => sum + amount(bill.sales_ex), 0));
  const cost = cents(bills.reduce((sum, bill) => sum + amount(bill.cost), 0));
  const profit = cents(salesEx - cost);
  const unknownLines = bills.reduce((sum, bill) => sum + Math.max(0, Math.trunc(amount(bill.unknown_lines))), 0);
  return {
    salesEx,
    cost,
    profit,
    marginPct: salesEx > 0 ? cents(profit / salesEx * 100) : null,
    unknownLines,
    billCount: bills.length,
    basis: payload?.basis || 'ex_gst'
  };
}
