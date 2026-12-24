import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { ThrottlerModule } from "@nestjs/throttler";

import { ENV } from "../config/config.module.js";
import type { Env } from "../config/env.js";
import { LiveEventsModule } from "../live/live-events.module.js";
import { LiveHubModule } from "../live/live-hub.module.js";
import { ApiTokensController } from "./api-tokens.controller.js";
import { ApiTokensService } from "./api-tokens.service.js";
import { AuthController } from "./auth.controller.js";
import { AuthGuard } from "./auth.guard.js";
import { AuthService } from "./auth.service.js";
import { TwoFactorService } from "./two-factor.service.js";
import { SessionsCleanup } from "./sessions.cleanup.js";

@Module({
  imports: [
    LiveHubModule,
    LiveEventsModule,
    // Only routes that opt in with ThrottlerGuard are limited (sign-in now, AI calls later).
    ThrottlerModule.forRootAsync({
      inject: [ENV],
      // Stricter in public mode: at most five attempts a minute per address (SPEC 4.8).
      useFactory: (env: Env) => [
        {
          ttl: 60_000,
          limit: env.PUBLIC_MODE ? Math.min(env.LOGIN_RATE_LIMIT, 5) : env.LOGIN_RATE_LIMIT,
        },
      ],
    }),
  ],
  controllers: [AuthController, ApiTokensController],
  providers: [
    AuthService,
    ApiTokensService,
    TwoFactorService,
    SessionsCleanup,
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [AuthService, TwoFactorService],
})
export class AuthModule {}
