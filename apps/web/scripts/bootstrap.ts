// First-deploy setup for a brand-new copy of the CRM with its own empty database.
// Runs on every deploy but does nothing unless BOOTSTRAP_COMPANY is set AND the database has no
// companies yet. Then it creates the company and its owner (as platform owner), applies the
// colors and logo, and prints a one-time password setup link into the build log, which only
// people on the hosting account can see. Nobody else ever sees or sets the password.
//
//   BOOTSTRAP_COMPANY, BOOTSTRAP_SLUG, BOOTSTRAP_OWNER_EMAIL, BOOTSTRAP_OWNER_NAME (required)
//   BOOTSTRAP_PRIMARY, BOOTSTRAP_SECONDARY (colors like #F7931E), BOOTSTRAP_DIVISIONS (roofing,restoration)
//   BOOTSTRAP_LOGO (path to a PNG/JPEG/WebP in the repo, from apps/web)
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createDatabase, createTenant, isDivision, saveLogo, type Division } from "@reroof/db";
import { createPasswordSetupLink, SETUP_LINK_HOURS } from "@reroof/auth";
import { isHexColor } from "@reroof/theme";

// Non-secret defaults can live in apps/web/bootstrap.json on a company's own branch; env wins.
const fileDefaults: Record<string, string> = (() => {
  const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "bootstrap.json");
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, string>) : {};
})();
const env = (k: string) => process.env[k]?.trim() || fileDefaults[k]?.trim() || "";
const company = env("BOOTSTRAP_COMPANY");
const url = env("DATABASE_URL");
if (!company || !url) process.exit(0);

const slug = env("BOOTSTRAP_SLUG");
const email = env("BOOTSTRAP_OWNER_EMAIL");
const name = env("BOOTSTRAP_OWNER_NAME");
if (!slug || !email || !name) {
  process.stderr.write("Bootstrap skipped: set BOOTSTRAP_SLUG, BOOTSTRAP_OWNER_EMAIL and BOOTSTRAP_OWNER_NAME.\n");
  process.exit(0);
}
const appUrl =
  env("APP_URL") || (env("VERCEL_PROJECT_PRODUCTION_URL") ? `https://${env("VERCEL_PROJECT_PRODUCTION_URL")}` : "");
const divisions = (env("BOOTSTRAP_DIVISIONS") || "roofing")
  .split(",")
  .map((d) => d.trim())
  .filter(isDivision);
const primary = env("BOOTSTRAP_PRIMARY");
const secondary = env("BOOTSTRAP_SECONDARY");

const db = createDatabase(url, { max: 1 });
try {
  const existing = await db.platform((tx) => tx.one<{ n: number }>("SELECT count(*)::int AS n FROM tenants"));
  if ((existing?.n ?? 0) > 0) {
    process.stdout.write("Bootstrap: a company already exists, nothing to do.\n");
  } else {
    const { tenantId, ownerId } = await createTenant(db, {
      slug,
      companyName: company,
      owner: { email, name },
      divisions: divisions as Division[],
    });
    await db.withTenant(tenantId, async (tx) => {
      if (isHexColor(primary) && isHexColor(secondary)) {
        await tx.query(
          "UPDATE tenant_settings SET primary_color = $1, secondary_color = $2, is_sample = false, updated_at = now()",
          [primary.toUpperCase(), secondary.toUpperCase()],
        );
      }
      const logo = env("BOOTSTRAP_LOGO");
      if (logo) {
        const here = path.dirname(fileURLToPath(import.meta.url));
        const problem = await saveLogo(tx, new Uint8Array(readFileSync(path.resolve(here, "..", logo))));
        if (problem) process.stdout.write(`Bootstrap: logo not saved: ${problem}\n`);
      }
    });
    await db.platform((tx) => tx.query("UPDATE users SET is_platform_admin = true WHERE id = $1", [ownerId]));
    const link = await createPasswordSetupLink(db, { userId: ownerId, baseUrl: appUrl });
    process.stdout.write(
      `Bootstrap: created ${company}. Owner sets a password within ${SETUP_LINK_HOURS} hours here:\n${link.url}\n`,
    );
  }
} finally {
  await db.close();
}
