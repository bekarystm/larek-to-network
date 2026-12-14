import { Body, Controller, Get, Inject, Post, Put, Query, Req, type PipeTransform } from '@nestjs/common';
import { z } from 'zod';
import type { PlayerRequest } from '../player.middleware.js';
import { GameService } from './game.service.js';
import { listAdaptationEvents, listAutomationRuns, listOperations, periodReport, reconcile } from './queries.js';
import { MAX_RUN_DAYS, PRODUCT_BY_ID } from './rules.js';
import { GameError } from './session.js';

class Valid<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: z.ZodType<T>) {}
  transform(value: unknown): T {
    const result = this.schema.safeParse(value ?? {});
    if (!result.success) throw new GameError(result.error.issues[0]?.message ?? 'Проверьте введённые данные.');
    return result.data;
  }
}

const whole = (label: string, min: number, max: number) => {
  const message = `${label}: целое число от ${min} до ${max.toLocaleString('ru-RU')}.`;
  return z.number({ error: message }).int(message).min(min, message).max(max, message);
};
const storeId = z.uuid('Выберите точку.');
const productId = z.number().int().refine((id) => PRODUCT_BY_ID.has(id), 'Такого товара нет.');
const unique = (list: { productId: number }[]) => new Set(list.map((l) => l.productId)).size === list.length;
const day = whole('День', 1, 1_000_000);

const supplySchema = z.object({
  storeId,
  lines: z.array(z.object({ productId, qty: whole('Количество', 1, 1000) })).min(1, 'Укажите количество хотя бы одного товара.')
    .refine(unique, 'Товар в заказе указан дважды.'),
});
const pricesSchema = z.object({
  storeId, prices: z.array(z.object({ productId, price: whole('Цена', 1, 100_000) })).min(1).refine(unique, 'Товар указан дважды.'),
});
const rulesSchema = z.object({
  storeId,
  rules: z.array(z.object({
    productId, minQty: whole('Порог', 1, 1000), targetQty: whole('Норма', 1, 1000), enabled: z.boolean(),
  }).refine((r) => r.targetQty >= r.minQty, 'Норма должна быть не меньше порога.')).min(1, 'Измените хотя бы одно правило.')
    .refine(unique, 'Товар указан дважды.'),
});
const copySchema = z.object({ fromId: storeId, toId: storeId });
const withdrawSchema = z.object({ amount: whole('Сумма', 1, 1_000_000_000) });
const upgradeSchema = z.object({ code: z.enum(['register', 'inventory']) });
const daySchema = z.object({ day });
const runSchema = z.object({ day, count: whole('Количество дней', 1, MAX_RUN_DAYS) });

const queryInt = (min: number, max: number) => z.coerce.number().int().min(min).max(max);
const pageSchema = z.object({ page: queryInt(1, 1_000_000).default(1), pageSize: queryInt(1, 200).default(50) });
const operationsSchema = pageSchema.extend({
  storeId: storeId.optional(),
  type: z.enum(['start_capital', 'supply', 'sale', 'write_off', 'fixed_cost', 'upgrade', 'store_open', 'withdrawal']).optional(),
  source: z.enum(['player', 'customer', 'automation', 'system']).optional(),
  productId: queryInt(1, 1000).optional(),
  from: queryInt(0, 1_000_000).optional(), to: queryInt(0, 1_000_000).optional(),
  q: z.string().trim().max(100).optional(),
});
const periodSchema = z.object({ from: queryInt(1, 1_000_000), to: queryInt(1, 1_000_000) })
  .refine((p) => p.from <= p.to, 'Начало периода позже конца.');

@Controller('api')
export class GameController {
  constructor(@Inject(GameService) private readonly game: GameService) {}

  @Get('state')
  state(@Req() req: PlayerRequest) { return this.game.state(req.playerId); }

  @Post('supplies')
  supply(@Req() req: PlayerRequest, @Body(new Valid(supplySchema)) body: z.infer<typeof supplySchema>) {
    return this.game.supply(req.playerId, body.storeId, body.lines);
  }
  @Put('prices')
  prices(@Req() req: PlayerRequest, @Body(new Valid(pricesSchema)) body: z.infer<typeof pricesSchema>) {
    return this.game.setPrices(req.playerId, body.storeId, body.prices);
  }
  @Put('rules')
  rules(@Req() req: PlayerRequest, @Body(new Valid(rulesSchema)) body: z.infer<typeof rulesSchema>) {
    return this.game.setRules(req.playerId, body.storeId, body.rules);
  }
  @Post('stores/copy-settings')
  copy(@Req() req: PlayerRequest, @Body(new Valid(copySchema)) body: z.infer<typeof copySchema>) {
    return this.game.copySettings(req.playerId, body.fromId, body.toId);
  }
  @Post('withdrawals')
  withdraw(@Req() req: PlayerRequest, @Body(new Valid(withdrawSchema)) body: z.infer<typeof withdrawSchema>) {
    return this.game.withdraw(req.playerId, body.amount);
  }
  @Post('upgrades')
  upgrade(@Req() req: PlayerRequest, @Body(new Valid(upgradeSchema)) body: z.infer<typeof upgradeSchema>) {
    return this.game.buyUpgrade(req.playerId, body.code);
  }
  @Post('expand')
  expand(@Req() req: PlayerRequest) { return this.game.expand(req.playerId); }

  @Post('customers/next')
  customer(@Req() req: PlayerRequest, @Body(new Valid(daySchema)) body: z.infer<typeof daySchema>) {
    return this.game.nextCustomer(req.playerId, body.day);
  }
  @Post('days/run')
  run(@Req() req: PlayerRequest, @Body(new Valid(runSchema)) body: z.infer<typeof runSchema>) {
    return this.game.runDays(req.playerId, body.day, body.count);
  }

  @Post('games/new')
  newGame(@Req() req: PlayerRequest) { return this.game.newGame(req.playerId); }
  @Post('games/demo')
  demo(@Req() req: PlayerRequest) { return this.game.demo(req.playerId); }
  @Post('games/reset-all')
  resetAll(@Req() req: PlayerRequest) { return this.game.resetAll(req.playerId); }
  @Post('adaptation/reset')
  resetAdaptation(@Req() req: PlayerRequest) { return this.game.resetAdaptation(req.playerId); }

  @Get('operations')
  operations(@Req() req: PlayerRequest, @Query(new Valid(operationsSchema)) query: z.infer<typeof operationsSchema>) {
    return this.game.read(req.playerId, (tx, s) => listOperations(tx, s.game.id, query));
  }
  @Get('report')
  report(@Req() req: PlayerRequest, @Query(new Valid(periodSchema)) { from, to }: z.infer<typeof periodSchema>) {
    return this.game.read(req.playerId, (tx, s) => periodReport(tx, s, from, to));
  }
  @Get('reconcile')
  reconcile(@Req() req: PlayerRequest, @Query(new Valid(periodSchema)) { from, to }: z.infer<typeof periodSchema>) {
    return this.game.read(req.playerId, (tx, s) => reconcile(tx, s, from, to));
  }
  @Get('automation-runs')
  runs(@Req() req: PlayerRequest, @Query(new Valid(pageSchema)) { page, pageSize }: z.infer<typeof pageSchema>) {
    return this.game.read(req.playerId, (tx, s) => listAutomationRuns(tx, s.game.id, page, pageSize));
  }
  @Get('adaptation-events')
  events(@Req() req: PlayerRequest, @Query(new Valid(pageSchema)) { page, pageSize }: z.infer<typeof pageSchema>) {
    return this.game.read(req.playerId, (tx, s) => listAdaptationEvents(tx, s.game.id, page, pageSize));
  }
}
