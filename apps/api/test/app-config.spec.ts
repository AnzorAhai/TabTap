import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../src/config/app-config";

function problemsOf(env: NodeJS.ProcessEnv): string[] {
  try {
    loadConfig(env);
  } catch (err) {
    if (err instanceof ConfigError) return err.problems;
    throw err;
  }
  throw new Error("expected loadConfig to throw");
}

describe("database connection", () => {
  it("refuses a transaction pooler, which would leak per-restaurant settings", () => {
    const load = (url: string) => () => loadConfig({ DATABASE_URL: url });
    expect(load("postgresql://u:p@aws-1.pooler.supabase.com:6543/postgres")).toThrow(/transaction pooler/);
    expect(load("postgresql://u:p@aws-1.pooler.supabase.com:5432/postgres")).not.toThrow();
  });
});

describe("loadConfig", () => {
  it("applies development defaults when only DATABASE_URL is set", () => {
    const config = loadConfig({ DATABASE_URL: "postgresql://localhost/tabtap" });

    expect(config.nodeEnv).toBe("development");
    expect(config.isProduction).toBe(false);
    expect(config.port).toBe(3000);
    expect(config.corsOrigins).toContain("http://localhost:5173");
    expect(config.corsOrigins).toContain("http://localhost:5174");
    expect(config.posConnectorType).toBe("mock");
    expect(config.paymentProviderType).toBe("mock");
    expect(config.rateLimitPerMinute).toBeGreaterThan(0);
  });

  it("parses production settings", () => {
    const config = loadConfig({
      NODE_ENV: "production",
      PORT: "10000",
      DATABASE_URL: "postgresql://db/tabtap",
      CORS_ORIGINS: "https://guest.example.com, https://admin.example.com",
      GUEST_APP_URL: "https://guest.example.com/",
      ADMIN_APP_URL: "https://admin.example.com",
    });

    expect(config.isProduction).toBe(true);
    expect(config.port).toBe(10000);
    expect(config.corsOrigins).toEqual(["https://guest.example.com", "https://admin.example.com"]);
    expect(config.guestAppUrl).toBe("https://guest.example.com");
    expect(config.adminAppUrl).toBe("https://admin.example.com");
    expect(config.sessionTtlDays).toBe(14);
  });

  it("requires DATABASE_URL", () => {
    expect(problemsOf({})).toEqual([expect.stringContaining("DATABASE_URL")]);
  });

  it("requires explicit CORS origins and admin URL in production instead of localhost defaults", () => {
    const problems = problemsOf({ NODE_ENV: "production", DATABASE_URL: "postgresql://db/tabtap" });
    expect(problems).toEqual([expect.stringContaining("CORS_ORIGINS"), expect.stringContaining("ADMIN_APP_URL")]);
  });

  it("has a guest data secret outside production, and only a given one in production", () => {
    const production = {
      NODE_ENV: "production",
      CORS_ORIGINS: "https://a.example",
      ADMIN_APP_URL: "https://b.example",
    };
    const DATABASE_URL = "postgresql://db/tabtap";

    expect(loadConfig({ DATABASE_URL }).guestDataKey).toBeTruthy();
    expect(loadConfig({ DATABASE_URL, ...production }).guestDataKey).toBeUndefined();
    const secret = "k".repeat(44);
    expect(loadConfig({ DATABASE_URL, ...production, GUEST_DATA_KEY: secret }).guestDataKey).toBe(secret);
    expect(problemsOf({ DATABASE_URL, GUEST_DATA_KEY: "too short" })).toEqual([
      expect.stringContaining("GUEST_DATA_KEY"),
    ]);
  });

  it("reports every problem at once", () => {
    const problems = problemsOf({
      DATABASE_URL: "postgresql://db/tabtap",
      PORT: "eighty",
      CORS_ORIGINS: "https://guest.example.com/path",
      POS_CONNECTOR_TYPE: "iiko",
      PAYMENT_PROVIDER_TYPE: "stripe",
    });

    expect(problems).toHaveLength(4);
    expect(problems.join("\n")).toMatch(/PORT/);
    expect(problems.join("\n")).toMatch(/bare origin/);
    expect(problems.join("\n")).toMatch(/POS_CONNECTOR_TYPE/);
    expect(problems.join("\n")).toMatch(/STRIPE_SECRET_KEY/);
  });
});
