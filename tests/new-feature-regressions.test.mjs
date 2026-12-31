import assert from 'node:assert/strict';
import test from 'node:test';
import { aggregateDailyProfit } from '../assets/js/daily-profit.js';
import { prioritizeInStock } from '../assets/js/stock-priority.js';

test('daily gross profit aggregates ex-GST sales and FIFO cost, and counts unknown-cost lines', () => {
  const result = aggregateDailyProfit({ basis: 'ex_gst', bills: {
    a: { sales_ex: 200, cost: 100, unknown_lines: 1 },
    b: { sales_ex: 100, cost: 75, unknown_lines: 0 }
  } });
  assert.deepEqual(result, { salesEx: 300, cost: 175, profit: 125, marginPct: 41.67, unknownLines: 1, billCount: 2, basis: 'ex_gst' });
});

test('daily gross margin is weighted from aggregate sales, not an average of bill margins', () => {
  const result = aggregateDailyProfit({ bills: {
    small: { sales_ex: 100, cost: 20 },
    large: { sales_ex: 900, cost: 720 }
  } });
  assert.equal(result.profit, 260);
  assert.equal(result.marginPct, 26);
});

test('empty daily profit payload returns zero profit and no undefined margin', () => {
  const result = aggregateDailyProfit(null);
  assert.equal(result.salesEx, 0);
  assert.equal(result.cost, 0);
  assert.equal(result.profit, 0);
  assert.equal(result.marginPct, null);
  assert.equal(result.billCount, 0);
});

test('eligible stock sorts first while relevance order remains stable within each stock group', () => {
  const items = [
    { id: 'unavailable-match-1', available_stock: 0 },
    { id: 'stocked-match-1', available_stock: 4 },
    { id: 'stocked-match-2', available_stock: 1 },
    { id: 'unavailable-match-2', available_stock: -2 },
    { id: 'unknown-stock', available_stock: null }
  ];
  const sorted = prioritizeInStock(items);
  assert.deepEqual(sorted.map(x => x.id), [
    'stocked-match-1', 'stocked-match-2', 'unavailable-match-1', 'unavailable-match-2', 'unknown-stock'
  ]);
  assert.deepEqual(items.map(x => x.id), [
    'unavailable-match-1', 'stocked-match-1', 'stocked-match-2', 'unavailable-match-2', 'unknown-stock'
  ]);
});
