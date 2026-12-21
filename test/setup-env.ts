// Shared environment defaults for Jest suites.
// Individual tests can still override any of these before booting an app.
process.env.NODE_ENV = "test";
process.env.LOG_LEVEL ??= "silent";
process.env.SWEEPER_INTERVAL_SECONDS ??= "0";
process.env.REDIS_EXPIRY_LISTENER_ENABLED ??= "false";

if (process.env.TEST_DATABASE_URL) {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
}
