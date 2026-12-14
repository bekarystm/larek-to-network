import { Inject, Injectable, type NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';
import { GameService } from './game/game.service.js';

export type PlayerRequest = Request & { playerId: string };
const COOKIE = 'player_id';
const YEAR_MS = 365 * 24 * 3600 * 1000;

/** Анонимный игрок: случайный id в httpOnly cookie, без регистрации. */
@Injectable()
export class PlayerMiddleware implements NestMiddleware {
  constructor(@Inject(GameService) private readonly game: GameService) {}

  async use(req: Request, res: Response, next: NextFunction) {
    const value = /(?:^|;\s*)player_id=([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?:;|$)/.exec(req.headers.cookie ?? '')?.[1];
    const playerId = await this.game.ensurePlayer(value ?? null);
    if (playerId !== value) res.cookie(COOKIE, playerId, { httpOnly: true, sameSite: 'lax', maxAge: YEAR_MS });
    (req as PlayerRequest).playerId = playerId;
    next();
  }
}
