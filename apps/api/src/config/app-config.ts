export const APP_CONFIG = Symbol("APP_CONFIG");

export type NodeEnv = "development" | "production" | "test";
export type PosConnectorType = "mock" | "demo";
export type PaymentProviderType = "mock" | "stripe";

export interface AppConfig {
  nodeEnv: NodeEnv;
  isProduction: boolean;
  port: number;
  databaseUrl: string;
  /** Browser origins allowed to call the API (guest app, admin panel). */
  corsOrigins: string[];
  /** Base URL of the guest app, used to build table QR links. */
  guestAppUrl: string;
  /** Base URL of the admin panel, used to build invite / password links. */
  adminAppUrl: string;
  /** How long a staff sign-in lasts. */
  sessionTtlDays: number;
  /** Off only in tests that fire many requests in a burst. */
  rateLimitEnabled: boolean;
  /** Requests per minute per client IP, applied to every route unless overridden. */
  rateLimitPerMinute: number;
  /** How long a started payment holds its items/shares before they are released. */
  paymentHoldMinutes: number;
  /**
   * Hold for payments confirmed outside a gateway (Pago Móvil, Zelle, cash, …): the guest
   * pays in another app or waits for the waiter, so they get longer.
   */
  offlineHoldMinutes: number;
  /** Demo: seconds after a reported reference until the simulated bank check decides. */
  simulatedCheckSeconds: number;
  /** JSON source of the official BCV USD→VES rate (DolarAPI format). */
  bcvRateUrl: string;
  /** Expiry sweeper and POS sync worker; off in tests, which drive them directly. */
  backgroundJobs: boolean;
  /** Where unexpected errors are reported; without it they only go to the logs. */
  sentryDsn?: string;
  /**
   * Secret that encrypts guest profiles. Without it (possible only in production, which
   * has no built-in one) the API doesn't offer guest profiles at all.
   */
  guestDataKey?: string;
  posConnectorType: PosConnectorType;
  paymentProviderType: PaymentProviderType;
  mockPaymentFlow: MockPaymentFlow;
  stripe: {
    secretKey?: string;
    webhookSecret?: string;
  };
}

export type MockPaymentFlow = "instant" | "manual";

const NODE_ENVS: readonly NodeEnv[] = ["development", "production", "test"];
const POS_CONNECTOR_TYPES: readonly PosConnectorType[] = ["mock", "demo"];
const PAYMENT_PROVIDER_TYPES: readonly PaymentProviderType[] = ["mock", "stripe"];
const MOCK_PAYMENT_FLOWS: readonly MockPaymentFlow[] = ["instant", "manual"];
const BOOLEANS = ["true", "false"] as const;
/** Outside production, so profiles work with no setup. Never protects real guests' details. */
const DEV_GUEST_DATA_KEY = "tabtap-development-only-guest-data-key";
const GUEST_DATA_KEY_MIN_LENGTH = 32;

const DEV_CORS_ORIGINS = [
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:5174",
  "http://127.0.0.1:5174",
];

export class ConfigError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid configuration:\n${problems.map((p) => `  - ${p}`).join("\n")}\nSee apps/api/.env.example`);
    this.name = "ConfigError";
  }
}

function oneOf<T extends string>(
  problems: string[],
  name: string,
  raw: string | undefined,
  allowed: readonly T[],
  fallback: T,
): T {
  const value = raw?.trim() || fallback;
  if (!(allowed as readonly string[]).includes(value)) {
    problems.push(`${name} must be one of: ${allowed.join(", ")} (got "${value}")`);
    return fallback;
  }
  return value as T;
}

function baseUrl(problems: string[], name: string, raw: string | undefined, fallback: string): string {
  const value = (raw?.trim() || fallback).replace(/\/+$/, "");
  try {
    new URL(value);
  } catch {
    problems.push(`${name} is not a valid URL (got "${value}")`);
  }
  return value;
}

function positiveInt(problems: string[], name: string, raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    problems.push(`${name} must be a positive integer (got "${raw}")`);
    return fallback;
  }
  return value;
}

function parseOrigins(problems: string[], raw: string): string[] {
  const origins = raw
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
  for (const origin of origins) {
    try {
      const url = new URL(origin);
      if (url.origin !== origin) {
        problems.push(`CORS_ORIGINS entry "${origin}" must be a bare origin like https://app.example.com`);
      }
    } catch {
      problems.push(`CORS_ORIGINS entry "${origin}" is not a valid URL`);
    }
  }
  return origins;
}

/**
 * Reads and validates all environment variables once at startup, so a
 * misconfigured deploy fails immediately with every problem listed.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const problems: string[] = [];

  const nodeEnv = oneOf(problems, "NODE_ENV", env.NODE_ENV, NODE_ENVS, "development");
  const isProduction = nodeEnv === "production";

  const databaseUrl = env.DATABASE_URL?.trim() ?? "";
  if (!databaseUrl) {
    problems.push("DATABASE_URL is required");
  } else if (/:6543(\/|$|\?)/.test(databaseUrl)) {
    // Per-restaurant restrictions are session state, which such a pooler would leak between clients.
    problems.push("DATABASE_URL must not use a transaction pooler (port 6543); use the session pooler (5432)");
  }

  let corsOrigins: string[];
  if (env.CORS_ORIGINS?.trim()) {
    corsOrigins = parseOrigins(problems, env.CORS_ORIGINS);
  } else if (isProduction) {
    problems.push("CORS_ORIGINS is required in production (comma-separated list of frontend origins)");
    corsOrigins = [];
  } else {
    corsOrigins = DEV_CORS_ORIGINS;
  }

  const guestAppUrl = baseUrl(problems, "GUEST_APP_URL", env.GUEST_APP_URL, "http://localhost:5173");
  const adminAppUrl = baseUrl(problems, "ADMIN_APP_URL", env.ADMIN_APP_URL, "http://localhost:5174");
  if (isProduction && !env.ADMIN_APP_URL?.trim()) {
    problems.push("ADMIN_APP_URL is required in production (the admin panel's URL, used in invite links)");
  }

  const paymentProviderType = oneOf(
    problems,
    "PAYMENT_PROVIDER_TYPE",
    env.PAYMENT_PROVIDER_TYPE,
    PAYMENT_PROVIDER_TYPES,
    "mock",
  );
  const stripeSecretKey = env.STRIPE_SECRET_KEY?.trim() || undefined;
  if (paymentProviderType === "stripe" && !stripeSecretKey) {
    problems.push("STRIPE_SECRET_KEY is required when PAYMENT_PROVIDER_TYPE=stripe");
  }

  let guestDataKey = env.GUEST_DATA_KEY?.trim() || undefined;
  if (guestDataKey && guestDataKey.length < GUEST_DATA_KEY_MIN_LENGTH) {
    problems.push(`GUEST_DATA_KEY must be at least ${GUEST_DATA_KEY_MIN_LENGTH} characters of random text`);
  }
  if (!guestDataKey && !isProduction) guestDataKey = DEV_GUEST_DATA_KEY;

  const config: AppConfig = {
    nodeEnv,
    isProduction,
    port: positiveInt(problems, "PORT", env.PORT, 3000),
    databaseUrl,
    corsOrigins,
    guestAppUrl,
    adminAppUrl,
    sessionTtlDays: positiveInt(problems, "SESSION_TTL_DAYS", env.SESSION_TTL_DAYS, 14),
    rateLimitEnabled: oneOf(problems, "RATE_LIMIT_ENABLED", env.RATE_LIMIT_ENABLED, BOOLEANS, "true") === "true",
    rateLimitPerMinute: positiveInt(problems, "RATE_LIMIT_PER_MINUTE", env.RATE_LIMIT_PER_MINUTE, 300),
    paymentHoldMinutes: positiveInt(problems, "PAYMENT_HOLD_MINUTES", env.PAYMENT_HOLD_MINUTES, 10),
    offlineHoldMinutes: positiveInt(problems, "PAYMENT_HOLD_MINUTES_OFFLINE", env.PAYMENT_HOLD_MINUTES_OFFLINE, 30),
    simulatedCheckSeconds: positiveInt(problems, "SIMULATED_CHECK_SECONDS", env.SIMULATED_CHECK_SECONDS, 5),
    bcvRateUrl: baseUrl(problems, "BCV_RATE_URL", env.BCV_RATE_URL, "https://ve.dolarapi.com/v1/dolares/oficial"),
    backgroundJobs: oneOf(problems, "BACKGROUND_JOBS", env.BACKGROUND_JOBS, BOOLEANS, "true") === "true",
    sentryDsn: env.SENTRY_DSN?.trim() || undefined,
    guestDataKey,
    posConnectorType: oneOf(problems, "POS_CONNECTOR_TYPE", env.POS_CONNECTOR_TYPE, POS_CONNECTOR_TYPES, "mock"),
    paymentProviderType,
    mockPaymentFlow: oneOf(problems, "MOCK_PAYMENT_FLOW", env.MOCK_PAYMENT_FLOW, MOCK_PAYMENT_FLOWS, "instant"),
    stripe: {
      secretKey: stripeSecretKey,
      webhookSecret: env.STRIPE_WEBHOOK_SECRET?.trim() || undefined,
    },
  };

  if (problems.length > 0) {
    throw new ConfigError(problems);
  }
  return config;
}
