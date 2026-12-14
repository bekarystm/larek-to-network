import 'reflect-metadata';
import path from 'node:path';
import {
  Catch, Module, type ArgumentsHost, type ExceptionFilter, type MiddlewareConsumer, type NestModule,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Response } from 'express';
import type { Database } from './db/database.js';
import { DATABASE } from './db/database.token.js';
import { GameController } from './game/game.controller.js';
import { GameService } from './game/game.service.js';
import { GameError } from './game/session.js';
import { PlayerMiddleware } from './player.middleware.js';

@Catch(GameError)
class GameErrorFilter implements ExceptionFilter<GameError> {
  catch(error: GameError, host: ArgumentsHost) {
    host.switchToHttp().getResponse<Response>().status(409).json({ message: error.message });
  }
}

export async function createApp(database: Database): Promise<NestExpressApplication> {
  @Module({
    controllers: [GameController],
    providers: [GameService, { provide: DATABASE, useValue: database }],
  })
  class AppModule implements NestModule {
    configure(consumer: MiddlewareConsumer) { consumer.apply(PlayerMiddleware).forRoutes(GameController); }
  }
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: ['error', 'warn'] });
  app.useGlobalFilters(new GameErrorFilter());
  app.disable('x-powered-by');
  app.useStaticAssets(path.join(process.cwd(), 'dist', 'public'));
  return app;
}
