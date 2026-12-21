export { createDatabase, TenantAccessError } from "./tenant-db.js";
export type { Database, PlatformTx, TenantTx } from "./tenant-db.js";
export { migrate } from "./migrate.js";
export type { MigrationResult } from "./migrate.js";
export { allocateJobNumber, FIRST_JOB_NUMBER } from "./job-numbers.js";
export { createTenant } from "./onboarding.js";
export type { NewTenant } from "./onboarding.js";
