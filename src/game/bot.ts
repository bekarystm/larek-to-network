import { PRODUCT_BY_ID, STORE_KINDS } from './rules.js';
import type { GameSession } from './session.js';

/** Утренние решения разумного игрока. Нужны для демо-партии и проверки баланса. */
export async function playMorning(session: GameSession, options: { experiments?: boolean } = {}) {
  const { game } = session;
  if (game.stage !== 'kiosk' && game.cash > 45_000 && !session.hasUpgrade('register')) await session.buyUpgrade('register');
  if (game.stage !== 'kiosk' && game.cash > 60_000 && !session.hasUpgrade('inventory')) await session.buyUpgrade('inventory');
  const next = session.nextExpansion();
  if (next && (await session.expansionChecks(next)).every((c) => c.ok)) await session.expand();

  for (const store of session.stores) {
    for (const product of session.productsOf(store.id)) {
      const normal = product.baseDemand * STORE_KINDS[store.kind].demandPct / 100
        * session.param('reputation', store.id, null) / 100;
      const rule = { minQty: Math.ceil(normal), targetQty: Math.ceil(normal * 1.15), enabled: true };
      const current = session.rule(store.id, product.id);
      if (current?.minQty !== rule.minQty || current.targetQty !== rule.targetQty) {
        await session.setRule(store.id, product.id, rule);
      }
    }
  }
  if (options.experiments) {
    // Первую неделю вода дорогая: в демо видно, как рынок ответил и как восстановился.
    const first = session.stores[0]!;
    const water = PRODUCT_BY_ID.get(2)!;
    if (game.day === 1) await session.setPrices(first.id, [{ productId: water.id, price: 250 }]);
    if (game.day === 8) await session.setPrices(first.id, [{ productId: water.id, price: water.refPrice }]);
  }
}
