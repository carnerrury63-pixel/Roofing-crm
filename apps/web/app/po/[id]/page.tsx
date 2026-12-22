import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { can } from "@reroof/auth";
import { getProfile, purchaseOrderForPrint } from "@reroof/db";
import { formatDollars } from "@reroof/workflow";
import { PrintButton } from "@/components/print-button";
import { mayOpenJob } from "@/lib/jobs";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Purchase order", robots: { index: false, follow: false } };

const day = (d: Date, tz: string) =>
  new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: tz }).format(d);

/** The supplier purchase order on the company's letterhead, ready to print or save as a PDF. */
export default async function PoPrintPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  if (!can(user.role, "orders.edit") && !can(user.role, "costs.view")) redirect("/");
  const { id } = await params;
  const data = await inDivision(user, async (tx) => {
    const po = await purchaseOrderForPrint(tx, id);
    if (po === null) return null;
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, po.jobId)))
      return null;
    const tz =
      (await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings"))?.time_zone ?? "America/Chicago";
    return { po, profile: await getProfile(tx), tz };
  });
  if (data === null) notFound();
  const { po, profile, tz } = data;
  const branding = await tenantBranding(user.tenantId);
  const from = [profile.street, [profile.city, profile.state, profile.zip].filter(Boolean).join(" ")].filter(Boolean);
  return (
    <main className="ho">
      <div className="ho-card inv po-sheet">
        {po.status !== "open" && (
          <p className="po-void">
            {po.status === "cancelled" ? `CANCELLED: ${po.cancelReason ?? ""}` : "REPLACED BY A NEWER REVISION"}
          </p>
        )}
        <header className="inv-head">
          {branding.logoUrl ? (
            <img className="inv-logo" src={branding.logoUrl} alt={branding.companyName} />
          ) : (
            <strong>{branding.companyName}</strong>
          )}
          <div className="inv-meta">
            <strong>Purchase order {po.name}</strong>
            <span>{day(po.createdAt, tz)}</span>
            {po.jobNumber !== null && <span>Job {po.jobNumber}</span>}
          </div>
        </header>
        <div className="po-parties">
          <div className="inv-to">
            <span>From</span>
            <strong>{branding.companyName}</strong>
            {from.map((l) => (
              <div key={l}>{l}</div>
            ))}
            {profile.phone && <div>{profile.phone}</div>}
            {profile.email && <div>{profile.email}</div>}
          </div>
          <div className="inv-to">
            <span>Supplier</span>
            <strong>{po.supplierName}</strong>
            {po.supplierRep && <div>Attn: {po.supplierRep}</div>}
          </div>
          <div className="inv-to">
            <span>Deliver to</span>
            <strong>{po.deliverTo}</strong>
          </div>
        </div>
        <table className="inv-lines po-lines">
          <thead>
            <tr>
              <th>Item #</th>
              <th>Description</th>
              <th className="num">Qty</th>
              <th className="num">Each</th>
              <th className="num">Total</th>
            </tr>
          </thead>
          <tbody>
            {po.lines.map((l, i) => (
              <tr key={i}>
                <td className="mono">{l.itemNumber}</td>
                <td>{l.description}</td>
                <td className="num">
                  {l.quantity} {l.uom}
                </td>
                <td className="num">{formatDollars(l.unitCents)}</td>
                <td className="num">{formatDollars(l.extendedCents)}</td>
              </tr>
            ))}
            <tr className="inv-total">
              <td colSpan={4}>Material total before tax</td>
              <td className="num">{formatDollars(po.totalCents)}</td>
            </tr>
          </tbody>
        </table>
        {po.note && <p className="small">Note: {po.note}</p>}
        <p className="inv-foot">
          Please reference PO {po.name} on the delivery ticket and invoice.
          {po.orderedBy ? ` Ordered by ${po.orderedBy}.` : ""}
        </p>
        <PrintButton />
      </div>
    </main>
  );
}
