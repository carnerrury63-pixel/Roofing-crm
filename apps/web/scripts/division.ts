// Turns a division on for an existing company, or sets who can use it.
//
//   DATABASE_URL=... node scripts/division.ts --company your-roofing --enable restoration
//   DATABASE_URL=... node scripts/division.ts --company your-roofing --email person@example.com --grant restoration
//   DATABASE_URL=... node scripts/division.ts --company your-roofing --email person@example.com --revoke roofing
//   DATABASE_URL=... node scripts/division.ts --company your-roofing --email person@example.com --search-all on|off
import { parseArgs } from "node:util";
import {
  createDatabase,
  enableDivision,
  grantDivision,
  isDivision,
  revokeDivision,
  setCrossDivisionSearch,
} from "@reroof/db";

const { values } = parseArgs({
  options: {
    company: { type: "string" },
    email: { type: "string" },
    enable: { type: "string" },
    grant: { type: "string" },
    revoke: { type: "string" },
    "search-all": { type: "string" },
  },
});

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

const url = process.env.DATABASE_URL ?? fail("Set DATABASE_URL first.");
const slug = values.company ?? fail("Add --company (the company's slug)");

const db = createDatabase(url, { max: 1 });
try {
  const tenant = await db.platform((tx) => tx.one<{ id: string }>("SELECT id FROM tenants WHERE slug = $1", [slug]));
  if (tenant === null) fail(`No company with slug ${slug}.`);
  const tenantId = tenant.id;

  if (values.enable) {
    if (!isDivision(values.enable)) fail("Use roofing or restoration.");
    await enableDivision(db, { tenantId, division: values.enable });
    process.stdout.write(`Turned on ${values.enable}. Owners have access to it.\n`);
  }

  if (values.grant || values.revoke || values["search-all"]) {
    const email = (values.email ?? fail("Add --email for the person")).trim().toLowerCase();
    const user = await db.platform((tx) => tx.one<{ id: string }>("SELECT id FROM users WHERE email = $1", [email]));
    if (user === null) fail(`No person with email ${email}.`);
    if (values.grant) {
      if (!isDivision(values.grant)) fail("Use roofing or restoration.");
      await grantDivision(db, { tenantId, userId: user.id, division: values.grant });
      process.stdout.write(`${email} can now use ${values.grant}.\n`);
    }
    if (values.revoke) {
      if (!isDivision(values.revoke)) fail("Use roofing or restoration.");
      await revokeDivision(db, { tenantId, userId: user.id, division: values.revoke });
      process.stdout.write(`${email} can no longer use ${values.revoke}.\n`);
    }
    if (values["search-all"]) {
      const allowed = values["search-all"] === "on";
      await setCrossDivisionSearch(db, { tenantId, userId: user.id, allowed });
      process.stdout.write(`All-divisions search ${allowed ? "on" : "off"} for ${email}.\n`);
    }
  }
} finally {
  await db.close();
}
