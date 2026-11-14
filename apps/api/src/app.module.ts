import { MiddlewareConsumer, Module, NestModule } from "@nestjs/common";
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from "@nestjs/core";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import { AdminModule } from "./admin/admin.module";
import { AuthModule } from "./auth/auth.module";
import { BillsModule } from "./bills/bills.module";
import { AllExceptionsFilter } from "./common/all-exceptions.filter";
import { RequestLoggerMiddleware } from "./common/request-logger.middleware";
import { APP_CONFIG, AppConfig } from "./config/app-config";
import { ConfigModule } from "./config/config.module";
import { DataModule } from "./data/data.module";
import { DatabaseModule } from "./database/database.module";
import { TenantScopeInterceptor } from "./database/tenant-scope.interceptor";
import { DemoPosModule } from "./demo-pos/demo-pos.module";
import { GuestsModule } from "./guests/guests.module";
import { HealthController } from "./health/health.controller";
import { PaymentsModule } from "./payments/payments.module";

@Module({
  imports: [
    ConfigModule,
    DatabaseModule,
    DataModule,
    ThrottlerModule.forRootAsync({
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => ({
        throttlers: [{ name: "default", ttl: 60_000, limit: config.rateLimitPerMinute }],
        skipIf: () => !config.rateLimitEnabled,
      }),
    }),
    AuthModule,
    BillsModule,
    PaymentsModule,
    GuestsModule,
    AdminModule,
    DemoPosModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_INTERCEPTOR, useClass: TenantScopeInterceptor },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestLoggerMiddleware).exclude("health").forRoutes("*");
  }
}
