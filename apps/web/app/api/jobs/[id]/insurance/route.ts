import { NextResponse } from "next/server";
import { can } from "@reroof/auth";
import { logCommunication, queueClaimEmail, reportCarrier, saveClaimDetails, setClaimCarrier } from "@reroof/db";
import { mayOpenJob, todayIn, UUID } from "@/lib/jobs";
import { appUrl, currentWorkingUser, inDivision, readOnlyBlock, sameOrigin } from "@/lib/server";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

/**
 * The job's Insurance box: pick the carrier, save the claim details, log a call or note,
 * note that the phone dialer was opened, or report wrong carrier details.
 */
export async function POST(request: Request, { params }: Ctx) {
  if (!sameOrigin(request)) return new NextResponse("Forbidden", { status: 403 });
  const user = await currentWorkingUser();
  if (user === null) return NextResponse.redirect(new URL("/login", request.url), 303);
  const locked = readOnlyBlock(request, user);
  if (locked) return locked;
  const { id } = await params;
  if (!UUID.test(id)) return new NextResponse("Not found", { status: 404 });
  const f = await request.formData();
  const t = (k: string, max = 200) => String(f.get(k) ?? "").slice(0, max);
  const action = t("action", 20);
  const back = new URL(`/jobs/${id}`, request.url);
  const result = await inDivision(user, async (tx) => {
    if (!(await mayOpenJob(tx, { userId: user.userId, canSeeAll: can(user.role, "jobs.view_all") }, id))) {
      return ["That job wasn't found."];
    }
    const tz =
      (await tx.one<{ time_zone: string }>("SELECT time_zone FROM tenant_settings"))?.time_zone ?? "America/Chicago";
    const today = todayIn(tz);
    // Logging calls and notes, and reporting wrong details, is open to anyone on the job; changing the claim needs edit rights.
    if ((action === "carrier" || action === "details") && !can(user.role, "jobs.edit"))
      return ["You can't change this claim."];
    if (action === "carrier") {
      const key = t("carrier", 80);
      const [kind, ref] = key.split(":");
      if (!ref || !UUID.test(ref)) return ["Pick a carrier from the list."];
      const p = await setClaimCarrier(
        tx,
        id,
        kind === "d" ? { directoryId: ref } : { companyCarrierId: ref },
        user.userId,
      );
      return p ? [p] : [];
    }
    if (action === "details") {
      return saveClaimDetails(
        tx,
        id,
        {
          claimNumber: t("claim", 60),
          policyNumber: t("policy", 60),
          dateOfLoss: t("loss", 10),
          causeOfLoss: t("cause", 20),
          underwriter: t("underwriter", 120),
          fieldName: t("field_name", 80),
          fieldPhone: t("field_phone", 30),
          fieldEmail: t("field_email", 320),
          deskName: t("desk_name", 80),
          deskPhone: t("desk_phone", 30),
          deskEmail: t("desk_email", 320),
          supplementContact: t("supplement_contact", 200),
          docsTo: t("docs_to", 320),
          assignedUserId: t("assigned", 40),
          adjusterMeetingOn: t("meeting", 10),
          status: t("status", 20),
          notes: t("notes", 4000),
          nextFollowUp: t("follow_up", 10),
        },
        { today, actorUserId: user.userId },
      );
    }
    if (action === "log" || action === "dialer") {
      return logCommunication(
        tx,
        {
          jobId: id,
          kind: action === "dialer" ? "dialer_opened" : t("kind", 20),
          withWhom: t("with", 120),
          outcome: action === "dialer" ? "" : t("outcome", 20),
          notes: t("notes", 4000),
          followUpOn: t("follow_up", 10),
          userId: user.userId,
        },
        { today },
      );
    }
    if (action === "email") {
      if (!can(user.role, "jobs.edit")) return ["You can't send claim emails."];
      return queueClaimEmail(tx, {
        jobId: id,
        doc: t("doc", 30),
        to: t("to", 320),
        note: t("note", 4000),
        confirmed: f.get("confirm") === "on",
        appUrl: appUrl(request),
        senderName: user.name,
        actorUserId: user.userId,
      });
    }
    if (action === "report") {
      return reportCarrier(tx, {
        carrierId: t("carrier", 40),
        field: t("field", 20),
        note: t("note", 1000),
        userId: user.userId,
      });
    }
    return ["Unknown action."];
  });
  // The dialer note is sent in the background when a number is tapped; it needs no page.
  if (action === "dialer") return new NextResponse(null, { status: result.length ? 400 : 204 });
  if (result.length) back.searchParams.set("ins_e", JSON.stringify(result));
  else back.searchParams.set("m", `ins_${action}`);
  back.hash = "insurance";
  return NextResponse.redirect(back, 303);
}
