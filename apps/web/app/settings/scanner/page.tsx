import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { can } from "@reroof/auth";
import { listScannerKeys } from "@reroof/db";
import { Shell } from "@/components/shell";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";
import { NewKeyForm } from "./new-key";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<Record<string, string | undefined>> };

function day(d: Date | null): string {
  return d ? new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(d) : "Never";
}

/** Restoration: connect the iPhone LiDAR scanner app to this company. */
export default async function ScannerSettingsPage({ searchParams }: Props) {
  const user = await requireUser();
  if (!can(user.role, "settings.manage")) redirect("/");
  const query = await searchParams;
  const [branding, keys] = await Promise.all([
    tenantBranding(user.tenantId),
    user.division === "restoration" ? inDivision(user, (tx) => listScannerKeys(tx)) : [],
  ]);
  const host = (await headers()).get("host") ?? "";
  const appUrl = `https://${host}`;

  return (
    <Shell user={user} branding={branding} section="scanner" title="Scanner app">
      {user.division !== "restoration" ? (
        <div className="empty">
          <strong>The scanner is for Restoration</strong>
          {user.divisions.some((d) => d.division === "restoration") ? (
            <form method="post" action="/api/division">
              <input type="hidden" name="division" value="restoration" />
              <input type="hidden" name="next" value="/settings/scanner" />
              <button className="btn btn-primary btn-sm" type="submit">
                Switch to Restoration
              </button>
            </form>
          ) : (
            "Restoration isn't turned on for your company."
          )}
        </div>
      ) : (
        <div className="settings-grid">
          {query.m === "revoked" && <p className="notice notice-ok span-all">Key turned off.</p>}
          <section className="panel">
            <h2 className="section-title">Connect a phone</h2>
            <ol className="scanner-steps">
              <li>Install the scanner app on an iPhone Pro (12 Pro or newer).</li>
              <li>Make a key below and copy it.</li>
              <li>
                In the app, tap the gear. Paste the key, and enter this address: <code>{appUrl}</code>
              </li>
              <li>Pick a job, scan each room, tap Send. Rooms and the estimate show on the job.</li>
            </ol>
            <NewKeyForm />
          </section>

          <section className="panel">
            <h2 className="section-title">Keys</h2>
            {keys.length === 0 ? (
              <p className="muted small">No keys yet.</p>
            ) : (
              <ul className="key-list">
                {keys.map((k) => (
                  <li key={k.id}>
                    <div>
                      <span className="card-name">{k.name}</span>
                      <span className="muted small block">
                        Made {day(k.createdAt)} · Last used {day(k.lastUsedAt)}
                        {k.revokedAt && ` · Turned off ${day(k.revokedAt)}`}
                      </span>
                    </div>
                    {k.revokedAt === null && (
                      <form method="post" action="/api/settings/scanner-keys">
                        <input type="hidden" name="revoke" value={k.id} />
                        <button className="btn btn-danger btn-sm" type="submit">
                          Turn off
                        </button>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <p className="muted small">Lost a phone? Turn its key off. The app stops working right away.</p>
          </section>
        </div>
      )}
    </Shell>
  );
}
