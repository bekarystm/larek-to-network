import assert from 'node:assert/strict';
import { test } from 'node:test';
import { computeAdaptation, type AdaptationSignals, type ReadParam } from '../src/game/adaptation.js';
import { buildCustomers, dailyDemand, priceMultiplier } from '../src/game/demand.js';
import { PRODUCTS } from '../src/game/rules.js';

const quiet: AdaptationSignals = { windowDays: 7, prices: [], stockouts: [], revenueShares: [], writeOffs: [] };
const at = (value: number): ReadParam => () => value;

test('множитель цены: 1 при обычной цене, границы 0 и 2', () => {
  assert.equal(priceMultiplier(200, 200), 1);
  assert.equal(priceMultiplier(300, 200), 0);
  assert.equal(priceMultiplier(1000, 200), 0);
  assert.equal(priceMultiplier(1, 200), 2);
});

test('спрос воспроизводим и растёт с репутацией', () => {
  const input = { product: PRODUCTS[0], kind: 'kiosk' as const, price: 150, reputation: 100, demandCoef: 100, seed: 5, day: 3, storeNo: 1 };
  assert.equal(dailyDemand(input), dailyDemand(input));
  assert.ok(dailyDemand({ ...input, reputation: 70 }) < dailyDemand(input));
});

test('покупатели вместе хотят ровно спрос дня', () => {
  const customers = buildCustomers([
    { storeId: 'a', storeNo: 1, productId: 1, qty: 31 }, { storeId: 'a', storeNo: 1, productId: 2, qty: 17 },
    { storeId: 'b', storeNo: 2, productId: 1, qty: 9 },
  ], 1, 1);
  const total = (store: string, product: number) => customers.filter((c) => c.storeId === store)
    .flatMap((c) => c.items).filter((i) => i.productId === product).reduce((sum, i) => sum + i.qty, 0);
  assert.deepEqual([total('a', 1), total('a', 2), total('b', 1)], [31, 17, 9]);
});

test('адаптация молчит, пока данных меньше трёх дней', () => {
  const signals = { ...quiet, windowDays: 2, prices: [{ storeId: 's', productId: 1, avgPrice: 300, refPrice: 150 }] };
  assert.deepEqual(computeAdaptation(signals, at(100)), []);
});

test('высокая цена снижает спрос шагом 0,05 и не ниже 0,70; ровно +15% не наказывается', () => {
  const prices = (avgPrice: number) => ({ ...quiet, prices: [{ storeId: 's', productId: 2, avgPrice, refPrice: 200 }] });
  const [change] = computeAdaptation(prices(250), at(100));
  assert.deepEqual([change?.before, change?.after, change?.evidence.overPct], [100, 95, 25]);
  assert.deepEqual(computeAdaptation(prices(250), at(70)), []);
  assert.deepEqual(computeAdaptation(prices(230), at(100)), []);
  assert.equal(computeAdaptation(prices(200), at(85))[0]?.after, 90);
});

test('репутация: падает от 3 дней нехватки, не меняется при 1–2, растёт до 1,10', () => {
  const run = (worstDays: number, value: number) =>
    computeAdaptation({ ...quiet, stockouts: [{ storeId: 's', days: 7, worstProductId: 1, worstDays }] }, at(value))[0]?.after;
  assert.equal(run(3, 100), 95);
  assert.equal(run(2, 100), undefined);
  assert.equal(run(0, 100), 105);
  assert.equal(run(0, 110), undefined);
});

test('зависимость от одного товара поднимает закупочную цену, списания дают только подсказку', () => {
  assert.equal(computeAdaptation({ ...quiet, revenueShares: [{ productId: 1, sharePct: 51 }] }, at(100))[0]?.after, 105);
  assert.equal(computeAdaptation({ ...quiet, revenueShares: [{ productId: 1, sharePct: 80 }] }, at(120)).length, 0);
  const [hint] = computeAdaptation({ ...quiet, writeOffs: [{ storeId: 's', writeOffCost: 200, supplyCost: 1000 }] }, at(100));
  assert.deepEqual([hint?.ruleCode, hint?.param], ['write_off', null]);
});
