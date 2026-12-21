// Creates a contractor and its owner, and prints a one-time link for the owner to
// choose their own password. Nobody else ever sees or sets the password.
//
//   DATABASE_URL=... APP_URL=https://your-app.vercel.app node scripts/create-owner.ts \
//     --company "Your Roofing Company" --slug your-roofing --email you@example.com --name "Your Name" \
//     [--primary "#16325C"] [--secondary "#0A0A0B"] [--platform-admin] [--divisions roofing,restoration]
import { parseArgs } from "node:util";
import { createDatabase, createTenant, isDivision, type Division } from "@reroof/db";
import { createPasswordSetupLink, SETUP_LINK_HOURS } from "@reroof/auth";
import { checkBrandColors, isHexColor } from "@reroof/theme";

const { values } = parseArgs({
  options: {
    company: { type: "string" },
    slug: { type: "string" },
    email: { type: "string" },
    name: { type: "string" },
    primary: { type: "string" },
    secondary: { type: "string" },
    "platform-admin": { type: "boolean", default: false },
    divisions: { type: "string", default: "roofing" },
  },
});

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

const url = process.env.DATABASE_URL ?? fail("Set DATABASE_URL first.");
const appUrl = process.env.APP_URL ?? fail("Set APP_URL to the app's address, for example https://your-app.vercel.app");
const company = values.company ?? fail("Add --company");
const slug = values.slug ?? fail("Add --slug (lowercase letters, numbers and dashes)");
const email = values.email ?? fail("Add --email");
const name = values.name ?? fail("Add --name");
for (const color of [values.primary, values.secondary]) {
  if (color !== undefined && !isHexColor(color)) fail(`${color} isn't a color like #16325C.`);
}

const divisions = (values.divisions ?? "roofing").split(",").map((d) => d.trim());
for (const d of divisions) if (!isDivision(d)) fail(`${d} isn't a division. Use roofing, restoration or both.`);

const db = createDatabase(url, { max: 1 });
try {
  const { tenantId, ownerId } = await createTenant(db, {
    slug,
    companyName: company,
    owner: { email, name },
    divisions: divisions as Division[],
  });
  if (values.primary || values.secondary) {
    await db.withTenant(tenantId, (tx) =>
      tx.query(
        `UPDATE tenant_settings SET primary_color = COALESCE($1, primary_color),
           secondary_color = COALESCE($2, secondary_color), is_sample = false, updated_at = now()`,
        [values.primary ?? null, values.secondary ?? null],
      ),
    );
    for (const w of checkBrandColors({
      primaryColor: values.primary ?? "#2563EB",
      secondaryColor: values.secondary ?? "#1E293B",
    })) {
      process.stdout.write(`Note on ${w.field}: ${w.message} (contrast ${w.ratio}:1)\n`);
    }
  }
  if (values["platform-admin"]) {
    await db.platform((tx) => tx.query("UPDATE users SET is_platform_admin = true WHERE id = $1", [ownerId]));
  }
  const link = await createPasswordSetupLink(db, { userId: ownerId, baseUrl: appUrl });
  process.stdout.write(
    `Created ${company} (${slug}).\nOpen this link within ${SETUP_LINK_HOURS} hours to choose your password:\n${link.url}\n`,
  );
} finally {
  await db.close();
}
