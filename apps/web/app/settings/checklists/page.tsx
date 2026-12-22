import { redirect } from "next/navigation";
import { can } from "@reroof/auth";
import { CHECKLIST_KINDS, CHECKLIST_MAX_ITEMS, CHECKLIST_TITLES, getChecklists } from "@reroof/db";
import { readErrors } from "@/components/onboarding";
import { Shell } from "@/components/shell";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<Record<string, string | undefined>> };

const ABOUT = {
  inspection: "What your salesperson or inspector checks at the house before the quote. Shown on every job.",
  install: "What your crew ticks off on their phone during the install. The office sees it on the job, too.",
} as const;

/** The company's two checklists, written in its own words. */
export default async function ChecklistSettingsPage({ searchParams }: Props) {
  const user = await requireUser();
  if (!can(user.role, "settings.manage")) redirect("/more");
  const query = await searchParams;
  const lists = await inDivision(user, (tx) => getChecklists(tx));
  const branding = await tenantBranding(user.tenantId);
  const errors = readErrors(query.e);
  return (
    <Shell user={user} branding={branding} section="company" title="Checklists">
      <p className="muted">
        Two checklists, in your words. Type one item per line, in the order you want them. Jobs already ticked keep
        their ticks for items you don&apos;t change.
      </p>
      {query.m && (CHECKLIST_KINDS as readonly string[]).includes(query.m) && (
        <p className="notice notice-ok">{CHECKLIST_TITLES[query.m as "inspection" | "install"]} saved.</p>
      )}
      {errors.length > 0 && <p className="notice notice-error">{errors.join(" ")}</p>}
      {CHECKLIST_KINDS.map((kind) => (
        <section className="panel" id={kind} key={kind}>
          <h2 className="section-title">{CHECKLIST_TITLES[kind]}</h2>
          <p className="small muted">{ABOUT[kind]}</p>
          <form className="stack" method="post" action="/api/settings/checklists">
            <input type="hidden" name="kind" value={kind} />
            <label>
              Items (one per line, up to {CHECKLIST_MAX_ITEMS})
              <textarea
                name="items"
                rows={Math.min(18, lists[kind].length + 3)}
                className="terms-box"
                defaultValue={lists[kind].map((i) => i.label).join("\n")}
              />
            </label>
            <div className="form-actions">
              <button className="btn btn-primary" type="submit">
                Save {CHECKLIST_TITLES[kind].toLowerCase()}
              </button>
            </div>
          </form>
        </section>
      ))}
    </Shell>
  );
}
