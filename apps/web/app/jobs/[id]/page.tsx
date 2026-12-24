import { Fragment } from "react";
import { notFound } from "next/navigation";
import { can } from "@reroof/auth";
import {
  currentMailbox,
  sendersFor,
  listPortalLinks,
  listReportLinks,
  PHOTO_TAGS,
  FILE_CATEGORIES,
  FILE_CATEGORY_LABELS,
  fileLookFromType,
  fileSize,
  listJobFiles,
  jobCustomValues,
  listCustomFields,
  showFieldValue,
  colorChoices,
  currentMeasurement,
  getJob,
  jobHistory,
  jobPurchaseOrders,
  latestOffer,
  listCrews,
  listPayments,
  fieldActivity,
  currentInvoice,
  jobStatus,
  listJobPhotos,
  getClaim,
  listCarriers,
  currentCertificate,
  certificateProblems,
  jobCosting,
  latestQuote,
  latestRoofScan,
  listOutbox,
  listRoomScans,
  getAccess,
  getEstimateSettings,
  getMitigation,
  getRestorationPriceBook,
  listWorkDays,
  listChangeOrders,
  currentAgreement,
  jobChecklist,
  listDocumentTemplates,
  listJobDocuments,
  claimDesk,
  listTeam,
  CLAIM_STATUSES,
  CLAIM_DOCS,
  CAUSES_OF_LOSS,
  COMMUNICATION_KINDS,
  CALL_OUTCOMES,
  listAppointments,
  APPOINTMENT_KINDS,
  APPOINTMENT_STATUSES,
  getApprovalRules,
  CHANGE_ORDER_STAGES,
} from "@reroof/db";
import {
  canMove,
  claimMoney,
  formatDollars,
  MILESTONE_LABELS,
  MILESTONES,
  milestoneOf,
  nextStages,
  requiredDepositCents,
  STAGE_LABELS,
  stageLabelsFor,
  type Milestone,
  type Stage,
  OVERRIDABLE_STAGES,
  OVERRIDE_REASON_MIN,
  quoteGoodThrough,
  balanceCents,
  CREW_STEP_COUNT,
  insuranceGateProblems,
  type JobSnapshot,
} from "@reroof/workflow";
import {
  ChangeOrdersPanel,
  ChoicePanel,
  CrewPicker,
  InstallPanel,
  PaymentsPanel,
  FieldPanel,
  InvoicePanel,
  StatusPanel,
  PhotosPanel,
  ClaimPanel,
  CostingPanel,
  MeasurementPanel,
  OutboxList,
  AgreementPanel,
  ChecklistPanel,
  DocumentsPanel,
  PurchaseOrderPanel,
  QuotePanel,
} from "@/components/job-panels";
import { FieldCamUpload } from "@/components/fieldcam";
import { JobFilesPanel, type FileRow } from "@/components/job-files";
import { PortalPanel } from "@/components/portal-panel";
import { PhotoReportBar } from "@/components/photo-report-bar";
import { EmailHomeowner } from "@/components/email-homeowner";
import { draftContractEmail, draftQuoteEmail } from "@/lib/quote-email";
import { mayRemoveFile, maySeeRemovedFiles } from "@/lib/files";
import { readErrors } from "@/components/onboarding";
import { JobJump } from "@/components/job-jump";
import { InsuranceBox } from "@/components/insurance-box";
import { clock } from "@/lib/appointments";
import { RoofScanPanel } from "@/components/roof-scan-panel";
import { estimateRooms, insuranceTotals, parseRooms, PLACEHOLDER_PRICE_BOOK } from "@reroof/interior";
import { RoomPanel } from "@/components/room-panel";
import { AccessPanel, AuthorizationPanel, MitigationPanel, WorkSchedulePanel } from "@/components/restoration-panels";
import { Shell } from "@/components/shell";
import { loadSnapshot, todayIn } from "@/lib/jobs";
import { roofScanOpenTo } from "@/lib/product";
import { db, inDivision, pageOrigin, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
};

function formatPhone(e164: string): string {
  const d = e164.replace(/^\+1/, "");
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}

function when(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

export default async function JobPage({ params, searchParams }: Props) {
  const user = await requireUser();
  const STAGE_LABELS = stageLabelsFor(user.division);
  const origin = await pageOrigin();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const query = await searchParams;
  // People who sign in with their work email can email homeowners from their own address.
  const ownSender = can(user.role, "prices.view")
    ? ((await db().platform((tx) => sendersFor(tx, user.tenantId, [user.userId]))).get(user.userId) ?? null)
    : null;

  const data = await inDivision(user, async (tx) => {
    const job = await getJob(tx, id);
    if (job === null) return null;
    if (!can(user.role, "jobs.view_all") && job.salesRepId !== user.userId) return null;
    const history = await jobHistory(tx, id);
    const loaded = await loadSnapshot(tx, id);
    const measurement = await currentMeasurement(tx, id);
    const roofScan = user.division === "roofing" && roofScanOpenTo(user) ? await latestRoofScan(tx, id) : null;
    const quote = await latestQuote(tx, id);
    const colors = quote ? await colorChoices(tx, id) : {};
    const choice = await tx.one<{
      selected_option_key: string | null;
      selections: Record<string, string>;
      contract_signed_on: string | null;
    }>(
      "SELECT selected_option_key, selections, to_char(contract_signed_on, 'YYYY-MM-DD') AS contract_signed_on FROM jobs WHERE id = $1",
      [id],
    );
    const orders = await jobPurchaseOrders(tx, id);
    const outbox = await listOutbox(tx, { jobId: id });
    const offer = await latestOffer(tx, id);
    const crews = can(user.role, "schedule.manage")
      ? await listCrews(tx, todayIn(loaded?.timeZone ?? "America/Chicago"))
      : [];
    const crewRow = await tx.one<{ crew_id: string | null; crew_name: string | null }>(
      "SELECT j.crew_id, c.name AS crew_name FROM jobs j LEFT JOIN crews c ON c.id = j.crew_id WHERE j.id = $1",
      [id],
    );
    const payments = can(user.role, "prices.view") ? await listPayments(tx, id) : [];
    const changeOrders = can(user.role, "prices.view") ? await listChangeOrders(tx, id) : [];
    const rules = await getApprovalRules(tx);
    const agreement = can(user.role, "prices.view") ? await currentAgreement(tx, id) : null;
    const jobDocs = await listJobDocuments(tx, id);
    const jobFiles = can(user.role, "jobs.edit")
      ? await listJobFiles(tx, id, { removed: maySeeRemovedFiles(user.role) })
      : [];
    const appointments = await listAppointments(tx, { jobId: id, includeCancelled: true });
    const inspection = await jobChecklist(tx, id, "inspection");
    const install = await jobChecklist(tx, id, "install");
    const docTemplates = can(user.role, "jobs.edit") ? await listDocumentTemplates(tx) : [];
    const field = await fieldActivity(tx, id);
    const invoice = await currentInvoice(tx, id);
    const status = await jobStatus(tx, id);
    const photos = await listJobPhotos(tx, id);
    const reportLinks = can(user.role, "photos.add") ? await listReportLinks(tx, id) : [];
    const mailbox = can(user.role, "prices.view") ? await currentMailbox(tx) : null;
    const canMail = mailbox !== null || ownSender !== null;
    const quoteDraft = canMail && quote ? await draftQuoteEmail(tx, id) : null;
    const contractDraft =
      canMail && agreement && !agreement.voidedAt
        ? await draftContractEmail(tx, id, agreement.signedAt !== null)
        : null;
    const portalLinks = can(user.role, "prices.view") ? await listPortalLinks(tx, id) : [];
    const costing = can(user.role, "costs.view") ? await jobCosting(tx, id) : null;
    const insurance =
      job.track === "insurance"
        ? {
            claim: await getClaim(tx, id),
            desk: await claimDesk(tx, id),
            team: (await listTeam(tx))
              .filter((t) => t.status !== "disabled")
              .map((t) => ({ userId: t.userId, name: t.name })),
            carriers: await listCarriers(tx),
            certificate: await currentCertificate(tx, id),
            certificateProblems: await certificateProblems(tx, id),
          }
        : null;
    const rooms = user.division === "restoration" ? await listRoomScans(tx, id) : [];
    // Restoration put-back: dry-out, access, the multi-day schedule and the company's estimate prices.
    const restoration =
      user.division === "restoration"
        ? {
            mitigation: await getMitigation(tx, id),
            access: await getAccess(tx, id),
            workDays: await listWorkDays(tx, id),
            book: await getRestorationPriceBook(tx),
            estimateSettings: await getEstimateSettings(tx),
          }
        : null;
    const customFields = await listCustomFields(tx);
    const customValues = customFields.length ? await jobCustomValues(tx, id) : {};
    return {
      customFields,
      customValues,
      job,
      history,
      loaded,
      measurement,
      roofScan,
      quote,
      colors,
      choice,
      orders,
      outbox,
      offer,
      crews,
      crewRow,
      agreement,
      jobDocs,
      jobFiles,
      appointments,
      docTemplates,
      inspection,
      install,
      field,
      invoice,
      status,
      photos,
      reportLinks,
      mailbox,
      portalLinks,
      quoteDraft,
      contractDraft,
      insurance,
      costing,
      payments,
      changeOrders,
      rules,
      rooms,
      restoration,
    };
  });
  if (data === null || data.loaded === null) notFound();
  const {
    job,
    history,
    loaded,
    measurement,
    roofScan,
    quote,
    colors,
    choice,
    orders,
    outbox,
    offer,
    crews,
    crewRow,
    agreement,
    jobDocs,
    jobFiles,
    appointments,
    docTemplates,
    inspection,
    install,
    payments,
    changeOrders,
    rules,
    field,
    invoice,
    status,
    photos,
    reportLinks,
    mailbox,
    portalLinks,
    quoteDraft,
    contractDraft,
    insurance,
    costing,
    rooms,
    restoration,
  } = data;
  const branding = await tenantBranding(user.tenantId);

  const stage = job.stage as Stage;
  const current = milestoneOf(stage);
  const today = todayIn(loaded.timeZone);
  const editable = can(user.role, "jobs.edit");
  const fileDay = (d: Date) =>
    new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: loaded.timeZone,
    }).format(d);
  const fileRow = (f: (typeof jobFiles)[number]): FileRow => ({
    id: f.id,
    category: f.category,
    name: f.name,
    note: f.note,
    ...fileLookFromType(f.contentType, f.name),
    size: fileSize(f.sizeBytes),
    added: fileDay(f.createdAt),
    by: f.uploadedByName,
    canRemove: mayRemoveFile(user, f),
    removed: f.removedAt ? { when: fileDay(f.removedAt), by: f.removedByName, why: f.removedWhy } : null,
  });
  const moves = nextStages({ track: job.track, stage })
    .filter((s) => s !== "lost")
    .map((s) => ({ stage: s, check: canMove(loaded.snapshot, s, loaded.settings, today) }));
  const canLose = nextStages({ track: job.track, stage }).includes("lost");
  const canOverride = rules.overrideRoles.includes(user.role);
  // The main way forward for this job; everything else goes under "Other options".
  const primary = moves.find((m) => !isBack(stage, m.stage)) ?? null;
  const others = moves.filter((m) => m !== primary);
  const primaryOverridable =
    primary !== null &&
    !primary.check.ok &&
    canOverride &&
    OVERRIDABLE_STAGES.has(primary.stage) &&
    rules.overridableStages.includes(primary.stage);
  const checklist = primary
    ? requirementsFor(primary.stage, loaded.snapshot, {
        depositRate: loaded.settings.depositRate,
        insuranceBlocking: loaded.settings.insuranceGateBlocking,
        agreementRequired: rules.requireAgreement,
        agreementSigned: agreement?.signedAt != null,
        today,
      })
    : [];
  const firstFix = checklist.find((c) => !c.done && !c.warnOnly && c.fix)?.fix ?? null;

  const parse = <T,>(text: string | undefined, fallback: T): T => {
    try {
      return text ? (JSON.parse(text) as T) : fallback;
    } catch {
      return fallback;
    }
  };
  const problems = parse<string[]>(query.p, []);
  const quoteProblems = parse<string[]>(query.qp, []);
  const measureErrors = parse<Record<string, string>>(query.me, {});
  const measureTyped = parse<Record<string, string> | null>(query.mv, null);
  const selectionProblems = parse<string[]>(query.sp, []);
  const beforeSale = ["lead", "needs_measurement", "measured", "presented"].includes(stage);
  const crewName = crewRow?.crew_name ?? null;
  // What the homeowner still owes: the contract (change orders included) less live payments, refunds counted back.
  const balanceCents =
    !beforeSale && stage !== "lost" && job.priceCents !== null && can(user.role, "prices.view")
      ? job.priceCents - payments.filter((p) => !p.voided).reduce((sum, p) => sum + p.amountCents, 0)
      : null;
  const movedTo = query.to && query.to in STAGE_LABELS ? STAGE_LABELS[query.to as Stage] : null;
  const milestoneLine: readonly Milestone[] = MILESTONES.filter((m) => m !== "cancelled");

  return (
    <Shell
      user={user}
      branding={branding}
      section="pipeline"
      title={
        <span className="job-title">
          <a className="crumb" href="/">
            Pipeline
          </a>
          <span>{job.customerName}</span>
        </span>
      }
    >
      {query.created === "1" && <p className="notice notice-ok">Lead saved.</p>}
      {query.m === "moved" && movedTo && query.to !== "sold" && <p className="notice notice-ok">Moved to {movedTo}.</p>}
      {query.m === "co_added" && <p className="notice notice-ok">Change order added. The contract price is updated.</p>}
      {query.m === "details" && <p className="notice notice-ok">Details saved.</p>}
      {query.mm && query.mm.length < 100 && <p className="notice notice-ok">{query.mm}</p>}
      {query.me && query.me.length < 300 && (
        <p className="notice notice-error" role="alert">
          {query.me}
        </p>
      )}
      {readErrors(query.e).length > 0 && (
        <div className="notice notice-error" role="alert">
          {readErrors(query.e).map((e) => (
            <p key={e}>{e}</p>
          ))}
        </div>
      )}
      {query.m === "doc_voided" && (
        <p className="notice notice-ok">Document voided. It stays on the job as a record.</p>
      )}
      {query.m === "agreement_voided" && (
        <p className="notice notice-ok">Agreement voided. Write up a new one when the homeowner is ready.</p>
      )}
      {query.m === "po_revised" && (
        <p className="notice notice-ok">Revised PO saved. It&apos;s in the outbox for the supplier.</p>
      )}
      {query.m === "po_cancelled" && (
        <p className="notice notice-ok">PO cancelled. The cancel notice is in the outbox for the supplier.</p>
      )}
      {query.m === "co_voided" && (
        <p className="notice notice-ok">Change order voided. The contract price is updated.</p>
      )}
      {query.m === "overridden" && movedTo && (
        <p className="notice notice-ok">
          Moved to {movedTo} by override. The reason is saved in the job&apos;s history.
        </p>
      )}
      {query.m === "measured" && <p className="notice notice-ok">Measurement saved. The office checks it next.</p>}
      {query.m === "scanned" && (
        <p className="notice notice-warn">
          The scan&apos;s numbers are in the form below, not saved yet. Compare them with the roof, add pipes and
          layers, then save.
        </p>
      )}
      {query.m === "checked" && <p className="notice notice-ok">Measurement checked. You can build the quote.</p>}
      {query.m === "quoted" && <p className="notice notice-ok">Quote built.</p>}
      {query.m === "room_removed" && <p className="notice notice-ok">Room taken off the estimate.</p>}
      {query.rp_job && (
        <p className="notice notice-error" role="alert">
          {parse<string[]>(query.rp_job, []).join(" ")}
        </p>
      )}
      {query.m === "room_error" && query.p && (
        <p className="notice notice-error" role="alert">
          {query.p.slice(0, 200)}
        </p>
      )}
      {query.m === "chosen" && <p className="notice notice-ok">Choice saved.</p>}
      {query.m === "crew" && <p className="notice notice-ok">Crew saved.</p>}
      {query.m === "paid" && <p className="notice notice-ok">Payment recorded.</p>}
      {query.m === "voided" && <p className="notice notice-ok">Payment voided. It stays in the history.</p>}
      {query.m === "dates" && (
        <p className="notice notice-ok">New install dates are ready. The old link stopped working.</p>
      )}
      {query.m === "moved" && query.to === "sold" && orders[0] && (
        <p className="notice notice-ok">
          Sold. Job #{job.jobNumber} and PO {orders[0].poNumber} are made. Check the outbox below for what goes out.
        </p>
      )}
      {query.m === "stale" && (
        <p className="notice notice-error" role="alert">
          Someone else just moved this job. Here&apos;s where it is now.
        </p>
      )}
      {query.m === "blocked" && problems.length > 0 && (
        <div className="notice notice-error" role="alert">
          {movedTo ? `Can't move to ${movedTo} yet:` : "Can't move yet:"}
          <ul className="tight">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </div>
      )}

      <section className="job-head panel">
        <div className="job-id">
          <div className="job-line">
            <span className="pill pill-strong">{STAGE_LABELS[stage]}</span>
            <span className={`tag tag-${job.track}`}>{job.track === "retail" ? "Retail" : "Insurance"}</span>
            {job.jobNumber !== null ? (
              <span className="mono muted">Job #{job.jobNumber}</span>
            ) : (
              <span className="muted small">Job number comes at Sold</span>
            )}
          </div>
          <p className="job-addr">
            {job.street}, {job.city}, {job.state} {job.zip}
          </p>
          <p className="job-sum">
            <span>
              <span className="muted">Customer</span> {job.customerName}
            </span>
            <span>
              <span className="muted">Rep</span> {job.salesRepName ?? "none yet"}
            </span>
            {crewName && (
              <span>
                <span className="muted">Crew</span> {crewName}
              </span>
            )}
            {job.installDate && (
              <span>
                <span className="muted">Install</span>{" "}
                {new Intl.DateTimeFormat("en-US", {
                  weekday: "short",
                  month: "short",
                  day: "numeric",
                  timeZone: "UTC",
                }).format(new Date(`${job.installDate.slice(0, 10)}T12:00:00Z`))}
              </span>
            )}
          </p>
        </div>
        {can(user.role, "prices.view") && (
          <div className="job-price">
            <span className="muted small">{job.priceCents !== null ? "Contract" : quote ? "Quoted" : "Contract"}</span>
            <strong className="mono">
              {job.priceCents !== null
                ? formatDollars(job.priceCents)
                : quote && quote.options.length > 0
                  ? quote.options.map((o) => formatDollars(o.priceCents)).join(" / ")
                  : "No quote yet"}
            </strong>
            {balanceCents !== null && (
              <span className={balanceCents > 0 ? "small" : "small muted"}>
                {balanceCents > 0
                  ? `Balance due ${formatDollars(balanceCents)}`
                  : balanceCents < 0
                    ? `Overpaid ${formatDollars(-balanceCents)}`
                    : "Paid in full"}
              </span>
            )}
            {job.soldTerms && (
              <span className="muted small">
                Quoted {formatDollars(job.soldTerms.listPriceCents)}
                {job.soldTerms.belowFloor ? " · under the profit floor, approved" : ""}
              </span>
            )}
          </div>
        )}
      </section>

      <ol className="milestones" aria-label="Milestones">
        {stage === "lost" ? (
          <li className="ms ms-current">Cancelled</li>
        ) : (
          milestoneLine.map((m) => {
            const idx = milestoneLine.indexOf(m);
            const at = milestoneLine.indexOf(current);
            const state = idx < at ? "done" : idx === at ? "current" : "todo";
            return (
              <li key={m} className={`ms ms-${state}`} aria-current={state === "current" ? "step" : undefined}>
                {MILESTONE_LABELS[m]}
              </li>
            );
          })
        )}
      </ol>

      <div className="job-wrap">
        <JobJump />

        <div className="job-grid">
          <section className="panel span-all next-card" id="next" data-jump="Next step">
            {moves.length === 0 ? (
              <>
                <h2 className="section-title">All done</h2>
                <p className="muted">This job is {stage === "lost" ? "lost" : "closed"}. Nothing left to do.</p>
              </>
            ) : (
              <>
                <p className="next-eyebrow">Next step</p>
                <h2 className="next-title">
                  {(user.division === "restoration" ? RESTORATION_NEXT_ACTION[stage] : undefined) ??
                    NEXT_ACTION[stage] ??
                    `Move to ${STAGE_LABELS[primary?.stage ?? stage]}`}
                </h2>
                {primary && (
                  <>
                    {checklist.length > 0 && (
                      <ul className="next-list">
                        {checklist.map((c) => (
                          <li key={c.label} className={c.done ? "done" : c.warnOnly ? "warn" : "todo"}>
                            <span className="next-mark" aria-hidden="true">
                              {c.done ? "✓" : c.warnOnly ? "!" : "○"}
                            </span>
                            <span className="next-label">{c.label}</span>
                            {!c.done && c.fix && editable && (
                              <a className="next-fix" href={c.fix.href}>
                                {c.fix.label}
                              </a>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                    {editable &&
                      (primary.check.ok ? (
                        <form method="post" action={`/api/jobs/${job.id}/move`} className="next-go">
                          <input type="hidden" name="from" value={stage} />
                          <input type="hidden" name="to" value={primary.stage} />
                          <button className="btn btn-primary next-btn" type="submit">
                            {(user.division === "restoration" ? RESTORATION_MOVE_LABEL[primary.stage] : undefined) ??
                              MOVE_LABEL[primary.stage] ??
                              `Move to ${STAGE_LABELS[primary.stage]}`}
                          </button>
                          {primary.check.warnings.length > 0 && (
                            <span className="small muted">Allowed. The items marked ! are worth a look first.</span>
                          )}
                        </form>
                      ) : stage === "measured" && !loaded.snapshot.hasQuote && can(user.role, "quotes.create") ? (
                        <form method="post" action={`/api/jobs/${job.id}/quote`} className="next-go">
                          <button className="btn btn-primary next-btn" type="submit">
                            Build the quote
                          </button>
                        </form>
                      ) : firstFix ? (
                        <a className="btn btn-primary next-btn" href={firstFix.href}>
                          {GO_LABEL[firstFix.href] ?? firstFix.label}
                        </a>
                      ) : null)}
                    {(user.division === "restoration" ? RESTORATION_AUTO_NOTE[stage] : AUTO_NOTE[stage]) && (
                      <p className="small muted next-note">
                        {user.division === "restoration" ? RESTORATION_AUTO_NOTE[stage] : AUTO_NOTE[stage]}
                      </p>
                    )}
                  </>
                )}
                {editable && (others.length > 0 || canLose || primaryOverridable) && (
                  <details className="next-more">
                    <summary>Other options</summary>
                    <ul className="steps">
                      {others.map(({ stage: to, check }) => (
                        <li key={to} className="step">
                          <div className="step-text">
                            <strong>
                              {isBack(stage, to) ? "Back to" : "Move to"} {STAGE_LABELS[to]}
                            </strong>
                            {!check.ok && (
                              <ul className="tight muted small">
                                {check.problems.map((p) => (
                                  <li key={p}>{p}</li>
                                ))}
                              </ul>
                            )}
                          </div>
                          <form method="post" action={`/api/jobs/${job.id}/move`}>
                            <input type="hidden" name="from" value={stage} />
                            <input type="hidden" name="to" value={to} />
                            <button className="btn btn-sm btn-quiet" type="submit" disabled={!check.ok}>
                              {isBack(stage, to) ? "Go back" : "Move"}
                            </button>
                          </form>
                        </li>
                      ))}
                    </ul>
                    {primaryOverridable && primary && (
                      <div className="override">
                        <p className="small">
                          <strong>Skip ahead to {STAGE_LABELS[primary.stage]} anyway</strong> (
                          {rules.overrideRoles.join(", ")} only, with a reason on record)
                        </p>
                        <form method="post" action={`/api/jobs/${job.id}/move`} className="override-form">
                          <input type="hidden" name="from" value={stage} />
                          <input type="hidden" name="to" value={primary.stage} />
                          <label>
                            Why is it OK to skip this?
                            <textarea
                              name="override"
                              required
                              minLength={OVERRIDE_REASON_MIN}
                              maxLength={300}
                              rows={2}
                              placeholder={
                                primary.stage === "closed"
                                  ? "Example: Homeowner disputed $250; owner agreed to write it off."
                                  : "Example: Financing approved; deposit comes with the first draw."
                              }
                            />
                          </label>
                          <button className="btn btn-sm" type="submit">
                            Move to {STAGE_LABELS[primary.stage]} anyway
                          </button>
                        </form>
                      </div>
                    )}
                    {canLose && (
                      <div className="lose">
                        <form method="post" action={`/api/jobs/${job.id}/move`} className="lose-form">
                          <input type="hidden" name="from" value={stage} />
                          <input type="hidden" name="to" value="lost" />
                          <span className="muted small">Homeowner said no? A lost job can&apos;t be reopened.</span>
                          <button className="btn btn-sm btn-danger" type="submit">
                            Mark as lost
                          </button>
                        </form>
                      </div>
                    )}
                  </details>
                )}
              </>
            )}
          </section>

          {insurance?.desk && (
            <InsuranceBox
              jobId={job.id}
              customerName={job.customerName}
              canEdit={editable}
              desk={insurance.desk}
              team={insurance.team}
              statuses={CLAIM_STATUSES}
              causes={CAUSES_OF_LOSS}
              kinds={COMMUNICATION_KINDS}
              outcomes={CALL_OUTCOMES}
              problems={parse<string[]>(query.ins_e, [])}
              saved={
                query.m === "ins_carrier"
                  ? "Carrier saved."
                  : query.m === "ins_details"
                    ? "Claim details saved."
                    : query.m === "ins_log"
                      ? "Added to the log."
                      : query.m === "ins_email"
                        ? "Claim email is in the Outbox, waiting for approval."
                        : query.m === "ins_report"
                          ? "Thanks. RooferPrime will check those details."
                          : null
              }
              today={today}
              docs={CLAIM_DOCS}
              hasCertificate={insurance.certificate !== null}
              hasInvoice={invoice !== null}
            />
          )}

          <section className="panel" id="homeowner" data-jump="Homeowner">
            <h2 className="section-title">Homeowner</h2>
            <dl className="facts">
              <dt>Name</dt>
              <dd>{job.customerName}</dd>
              <dt>Phone</dt>
              <dd>
                {job.customerPhone ? (
                  <a href={`tel:${job.customerPhone}`}>{formatPhone(job.customerPhone)}</a>
                ) : (
                  <span className="muted">None</span>
                )}
              </dd>
              <dt>Email</dt>
              <dd>
                {job.customerEmail ? (
                  <a href={`mailto:${job.customerEmail}`}>{job.customerEmail}</a>
                ) : (
                  <span className="muted">None</span>
                )}
              </dd>
              <dt>Language</dt>
              <dd>{job.customerLocale === "es" ? "Spanish" : "English"}</dd>
              <dt>Salesperson</dt>
              <dd>{job.salesRepName ?? <span className="muted">Nobody yet</span>}</dd>
              <dt>Source</dt>
              <dd>{job.source}</dd>
            </dl>
          </section>

          {data.customFields.length > 0 && (
            <section className="panel" id="details" data-jump="Details">
              <h2 className="section-title">More details</h2>
              {can(user.role, "jobs.edit") ? (
                <form className="form-grid" method="post" action={`/api/jobs/${job.id}/fields`}>
                  {data.customFields.map((f) => {
                    const v = data.customValues[f.id] ?? "";
                    const name = `f_${f.id}`;
                    return (
                      <label key={f.id}>
                        {f.label}
                        {f.kind === "yes_no" || f.kind === "choice" ? (
                          <select name={name} defaultValue={v}>
                            <option value="">—</option>
                            {(f.kind === "yes_no" ? ["yes", "no"] : f.choices).map((c) => (
                              <option key={c} value={c}>
                                {f.kind === "yes_no" ? (c === "yes" ? "Yes" : "No") : c}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            name={name}
                            type={f.kind === "date" ? "date" : "text"}
                            inputMode={f.kind === "number" ? "decimal" : undefined}
                            defaultValue={v}
                            maxLength={500}
                          />
                        )}
                      </label>
                    );
                  })}
                  <div className="form-actions">
                    <button className="btn btn-quiet btn-sm" type="submit">
                      Save details
                    </button>
                  </div>
                </form>
              ) : (
                <dl className="facts">
                  {data.customFields.map((f) => (
                    <Fragment key={f.id}>
                      <dt>{f.label}</dt>
                      <dd>{showFieldValue(f, data.customValues[f.id]) || <span className="muted">—</span>}</dd>
                    </Fragment>
                  ))}
                </dl>
              )}
            </section>
          )}

          <section className="panel" id="appointments" data-jump="Appointments">
            <div className="panel-head">
              <h2 className="section-title">Appointments</h2>
              <a className="btn btn-quiet btn-sm" href={`/appointments/new?job=${job.id}`}>
                Book
              </a>
            </div>
            {appointments.length === 0 ? (
              <p className="muted small">None yet. Book the inspection, estimate or adjuster meeting here.</p>
            ) : (
              <ul className="appt-job-list">
                {appointments.map((a) => (
                  <li key={a.id} className={`s-${a.status}`}>
                    <a href={`/appointments/${a.id}`}>
                      <strong>{APPOINTMENT_KINDS[a.kind]}</strong>
                      <span>
                        {new Intl.DateTimeFormat("en-US", {
                          weekday: "short",
                          month: "short",
                          day: "numeric",
                          timeZone: "UTC",
                        }).format(new Date(`${a.date}T12:00:00Z`))}{" "}
                        · {clock(a.start)} · {a.repName}
                      </span>
                    </a>
                    <span className={`appt-status s-${a.status}`}>{APPOINTMENT_STATUSES[a.status]}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {status !== null && (status.choices.length > 0 || status.status !== null) && (
            <StatusPanel
              jobId={job.id}
              view={status}
              canEdit={can(user.role, "jobs.progress")}
              problem={query.sp ?? null}
              timeZone={loaded.timeZone}
            />
          )}

          {/* Roof measurements and shingle quotes are Roofing tools. Restoration gets room scans instead. */}
          {user.division === "roofing" ? (
            <>
              {roofScanOpenTo(user) && (
                <RoofScanPanel
                  jobId={job.id}
                  scan={roofScan}
                  editable={editable && stage !== "lost" && stage !== "closed"}
                  startProblem={query.rs ?? null}
                />
              )}

              <MeasurementPanel
                jobId={job.id}
                measurement={measurement}
                editable={editable && stage !== "lost" && stage !== "closed"}
                canCheck={editable && can(user.role, "jobs.view_all")}
                errors={measureErrors}
                typed={measureTyped}
                timeZone={loaded.timeZone}
              />

              <QuotePanel
                jobId={job.id}
                quote={quote}
                stale={quote !== null && measurement !== null && quote.measurementId !== measurement.id}
                canQuote={can(user.role, "quotes.create") && measurement?.checkedAt != null && stage !== "lost"}
                showPrices={can(user.role, "prices.view")}
                showCosts={can(user.role, "costs.view")}
                problems={quoteProblems}
                timeZone={loaded.timeZone}
                goodThrough={quote ? quoteGoodThrough(quote.madeOn, rules.quoteValidDays) : null}
                today={todayIn(loaded.timeZone)}
                locked={!beforeSale}
                email={
                  quote && can(user.role, "prices.view") && stage !== "lost" ? (
                    <EmailHomeowner
                      jobId={job.id}
                      what="quote"
                      to={job.customerEmail ?? ""}
                      subject={quoteDraft && "subject" in quoteDraft ? quoteDraft.subject : ""}
                      body={quoteDraft && "body" in quoteDraft ? quoteDraft.body : ""}
                      connected={mailbox !== null || ownSender !== null}
                      canConnect={can(user.role, "settings.manage")}
                      attachmentName="Roof quote (PDF)"
                    />
                  ) : null
                }
              />
            </>
          ) : (
            <RoomPanel
              jobId={job.id}
              rooms={rooms}
              editable={editable && stage !== "lost" && stage !== "closed"}
              showPrices={can(user.role, "prices.view")}
              canSetUp={can(user.role, "settings.manage")}
              book={restoration?.book ?? PLACEHOLDER_PRICE_BOOK}
              settings={restoration?.estimateSettings ?? { overheadPct: 0, profitPct: 0, taxPct: 0 }}
            />
          )}
          {restoration !== null && can(user.role, "prices.view") && stage !== "lost" && (
            <AuthorizationPanel
              jobId={job.id}
              signedOn={loaded.snapshot.signedOn}
              priceCents={job.basePriceCents ?? null}
              suggestedCents={(() => {
                const parsed = parseRooms({
                  rooms: rooms.map((r) => ({
                    id: r.clientId,
                    name: r.name,
                    type: r.type,
                    measurements: r.measurements,
                    scopes: r.scopes,
                  })),
                });
                if (!parsed.ok || parsed.rooms.length === 0) return null;
                return insuranceTotals(estimateRooms(parsed.rooms, restoration.book), restoration.estimateSettings)
                  .totalCents;
              })()}
              canEdit={
                can(user.role, "quotes.create") && !["invoiced", "depreciation_release", "closed"].includes(stage)
              }
              saved={query.m === "authorization_saved"}
              problems={parse<string[]>(query.rp_authorization, [])}
              today={today}
            />
          )}

          {quote !== null && beforeSale && editable && can(user.role, "prices.view") && (
            <ChoicePanel
              jobId={job.id}
              quote={quote}
              colors={colors}
              selectedKey={choice?.selected_option_key ?? null}
              selections={choice?.selections ?? {}}
              signedOn={choice?.contract_signed_on ?? null}
              today={today}
              problems={selectionProblems}
              soldPriceCents={job.priceCents}
              canApproveBelowFloor={rules.belowFloorRoles.includes(user.role)}
              repDiscount={{ mode: rules.repDiscount, maxPct: rules.repDiscountMaxPct }}
            />
          )}

          {can(user.role, "prices.view") &&
            quote !== null &&
            (beforeSale || agreement !== null) &&
            stage !== "lost" && (
              <AgreementPanel
                jobId={job.id}
                agreement={agreement}
                canPrepare={beforeSale && editable && can(user.role, "quotes.create")}
                canVoid={beforeSale && rules.creditRoles.includes(user.role)}
                ready={
                  choice?.selected_option_key != null && job.priceCents !== null && Boolean(choice?.selections?.field)
                }
                required={rules.requireAgreement}
                problems={parse<string[]>(query.agp, [])}
                timeZone={loaded.timeZone}
                email={
                  agreement && !agreement.voidedAt ? (
                    <EmailHomeowner
                      jobId={job.id}
                      what="contract"
                      to={job.customerEmail ?? ""}
                      subject={contractDraft && "subject" in contractDraft ? contractDraft.subject : ""}
                      body={contractDraft && "body" in contractDraft ? contractDraft.body : ""}
                      connected={mailbox !== null || ownSender !== null}
                      canConnect={can(user.role, "settings.manage")}
                      attachmentName={agreement.signedAt ? "Signed agreement (PDF)" : "Agreement (PDF)"}
                    />
                  ) : null
                }
              />
            )}
          {can(user.role, "prices.view") && quote !== null && stage !== "lost" && (
            <PortalPanel
              jobId={job.id}
              homeownerEmail={job.customerEmail ?? ""}
              canEmail={mailbox !== null || ownSender !== null}
              canEdit={can(user.role, "jobs.edit")}
              message={query.pm && query.pm.length < 250 ? query.pm : null}
              problem={query.pe && query.pe.length < 250 ? query.pe : null}
              links={portalLinks.map((l) => {
                const live = l.revokedAt === null && l.expiresAt > new Date();
                const made = l.createdAt.toLocaleDateString("en-US", {
                  timeZone: loaded.timeZone,
                  month: "short",
                  day: "numeric",
                });
                return {
                  id: l.id,
                  live,
                  label: `Made ${made}${l.createdBy ? ` by ${l.createdBy}` : ""}`,
                  opened: !live
                    ? l.revokedAt
                      ? "turned off"
                      : "expired"
                    : l.openedCount === 0
                      ? "not opened yet"
                      : `opened ${l.openedCount} time${l.openedCount === 1 ? "" : "s"}`,
                };
              })}
            />
          )}
          <ChecklistPanel
            jobId={job.id}
            kind="inspection"
            title="Inspection checklist"
            lines={inspection}
            canTick={editable && can(user.role, "jobs.edit")}
            problem={query.ckp && query.ckp.length < 200 ? query.ckp : null}
            timeZone={loaded.timeZone}
          />
          {!beforeSale && stage !== "lost" && (
            <ChecklistPanel
              jobId={job.id}
              kind="install"
              title="Install checklist"
              lines={install}
              canTick={editable && can(user.role, "jobs.edit")}
              problem={null}
              timeZone={loaded.timeZone}
            />
          )}
          {can(user.role, "jobs.edit") && (
            <JobFilesPanel
              jobId={job.id}
              files={jobFiles.filter((f) => !f.removedAt).map(fileRow)}
              removed={jobFiles.filter((f) => f.removedAt).map(fileRow)}
              categories={FILE_CATEGORIES.map((k) => [k, FILE_CATEGORY_LABELS[k]])}
              canAdd={editable && !user.readOnly}
              message={
                query.fm === "update"
                  ? "File saved."
                  : query.fm === "remove"
                    ? "File removed. It's kept under Removed files."
                    : query.fm === "restore"
                      ? "File put back."
                      : null
              }
              problem={query.fe ? String(query.fe).slice(0, 200) : null}
            />
          )}
          {(jobDocs.length > 0 || docTemplates.length > 0 || can(user.role, "settings.manage")) && (
            <DocumentsPanel
              jobId={job.id}
              docs={jobDocs}
              templates={docTemplates}
              canPrepare={editable && can(user.role, "jobs.edit")}
              canVoid={can(user.role, "settings.manage") || user.role === "manager"}
              problems={parse<string[]>(query.dcp, [])}
              timeZone={loaded.timeZone}
            />
          )}
          {restoration !== null && stage !== "lost" && (
            <WorkSchedulePanel
              jobId={job.id}
              days={restoration.workDays}
              crews={crews.map((c) => ({ id: c.id, name: c.name }))}
              canEdit={can(user.role, "schedule.manage") && stage !== "closed"}
              problems={parse<string[]>(query.rp_schedule, [])}
              saved={
                query.m === "days_added"
                  ? "Added to the schedule."
                  : query.m === "day_done"
                    ? "Marked done."
                    : query.m === "day_removed"
                      ? "Taken off the schedule."
                      : null
              }
              today={today}
            />
          )}
          {restoration === null && !beforeSale && stage !== "lost" && (
            <InstallPanel
              jobId={job.id}
              installDate={job.installDate}
              offer={offer}
              link={offer ? `${origin}/pick/${offer.token}` : null}
              canOffer={can(user.role, "schedule.manage") && stage !== "closed"}
              problem={query.dp ?? null}
            >
              {can(user.role, "schedule.manage") ? (
                <CrewPicker
                  jobId={job.id}
                  crews={crews.map((c) => ({ id: c.id, name: c.name, coi: c.coi }))}
                  crewId={crewRow?.crew_id ?? null}
                  problem={query.cp ?? null}
                />
              ) : (
                <p className="small">Crew: {crewRow?.crew_name ?? "not assigned yet"}</p>
              )}
            </InstallPanel>
          )}

          {restoration !== null && (
            <>
              <MitigationPanel
                jobId={job.id}
                mitigation={restoration.mitigation}
                canEdit={editable}
                problems={parse<string[]>(query.rp_mitigation, [])}
                saved={query.m === "mitigation_saved"}
                today={today}
              />
              <AccessPanel
                jobId={job.id}
                access={restoration.access}
                canEdit={editable}
                saved={query.m === "access_saved"}
              />
            </>
          )}

          {insurance !== null && (
            <ClaimPanel
              jobId={job.id}
              claim={insurance.claim}
              money={
                insurance.claim?.scopeTotalCents != null && job.priceCents !== null
                  ? claimMoney({
                      scopeCents: insurance.claim.scopeTotalCents,
                      supplementsCents: insurance.claim.supplementCents ?? 0,
                      depreciationCents: insurance.claim.depreciationCents ?? 0,
                      deductibleCents: insurance.claim.deductibleCents ?? 0,
                      contractCents: job.priceCents,
                      payments: payments.filter((p) => !p.voided),
                    })
                  : null
              }
              carriers={insurance.carriers}
              certificate={insurance.certificate}
              certificateProblems={insurance.certificateProblems}
              canEdit={editable}
              problems={parse<string[]>(query.cp_claim, [])}
              saved={
                query.m === "claim_saved"
                  ? "Claim saved."
                  : query.m === "coc_sent"
                    ? "Certificate queued in the Outbox to the carrier."
                    : null
              }
            />
          )}

          <PhotosPanel
            jobId={job.id}
            photos={photos}
            canAdd={can(user.role, "photos.add")}
            canDelete={can(user.role, "jobs.edit")}
            timeZone={loaded.timeZone}
            report={
              <PhotoReportBar
                jobId={job.id}
                canShare={can(user.role, "photos.add") && !user.readOnly}
                photos={photos.map((p) => ({
                  id: p.id,
                  tag: p.tag,
                  tagName: PHOTO_TAGS[p.tag] ?? p.tag,
                  thumb: `/api/photos/${p.id}?size=thumb${p.markedAt ? `&v=${Date.parse(p.markedAt)}` : ""}`,
                }))}
                links={reportLinks.map((l) => {
                  const live = !l.revokedAt && l.expiresAt > new Date();
                  const day = (d: Date) =>
                    new Intl.DateTimeFormat("en-US", {
                      month: "short",
                      day: "numeric",
                      timeZone: loaded.timeZone,
                    }).format(d);
                  return {
                    id: l.id,
                    title: l.title,
                    live,
                    label: l.revokedAt
                      ? `Turned off ${day(l.revokedAt)}`
                      : live
                        ? `Works until ${day(l.expiresAt)}${l.createdBy ? ` · sent by ${l.createdBy}` : ""}`
                        : `Expired ${day(l.expiresAt)}`,
                    opened:
                      l.openedCount === 0
                        ? "not opened yet"
                        : `opened ${l.openedCount} ${l.openedCount === 1 ? "time" : "times"}`,
                  };
                })}
              />
            }
            upload={
              <FieldCamUpload
                jobId={job.id}
                defaultTag={photos.some((p) => p.isCover || p.tag === "front") ? "progress" : "front"}
              />
            }
          />

          {(field.steps.length > 0 || field.notes.length > 0) && (
            <FieldPanel
              jobId={job.id}
              field={field}
              timeZone={loaded.timeZone}
              canClear={can(user.role, "jobs.progress")}
            />
          )}

          {invoice !== null && can(user.role, "prices.view") && (
            <InvoicePanel
              invoice={invoice}
              link={`${origin}/invoice/${invoice.token}`}
              paidCents={payments.filter((p) => !p.voided).reduce((s, p) => s + p.amountCents, 0)}
            />
          )}

          {!beforeSale && stage !== "lost" && can(user.role, "prices.view") && (
            <ChangeOrdersPanel
              jobId={job.id}
              changeOrders={changeOrders}
              basePriceCents={job.basePriceCents}
              canAdd={
                (can(user.role, "quotes.create") || rules.creditRoles.includes(user.role)) &&
                CHANGE_ORDER_STAGES.includes(stage)
              }
              canCredit={rules.creditRoles.includes(user.role) && CHANGE_ORDER_STAGES.includes(stage)}
              problems={parse<string[]>(query.cop, [])}
              today={today}
            />
          )}

          {!beforeSale && stage !== "lost" && can(user.role, "prices.view") && (
            <PaymentsPanel
              jobId={job.id}
              payments={payments}
              priceCents={job.priceCents}
              depositNeededCents={
                job.track === "retail" && job.priceCents !== null && ["sold"].includes(stage)
                  ? requiredDepositCents({ priceCents: job.priceCents }, loaded.settings)
                  : null
              }
              canRecord={can(user.role, "books.edit")}
              canRefund={can(user.role, "books.edit") && rules.refundRoles.includes(user.role)}
              overpayment={rules.overpayment}
              problems={parse<string[]>(query.pp, [])}
              today={today}
              openForm={
                (stage === "invoiced" || stage === "depreciation_release") &&
                job.priceCents !== null &&
                payments.filter((p) => !p.voided).reduce((s, p) => s + p.amountCents, 0) < job.priceCents
              }
            />
          )}

          {costing !== null && !beforeSale && stage !== "lost" && (
            <CostingPanel
              jobId={job.id}
              costing={costing}
              canRecord={can(user.role, "books.edit")}
              problems={parse<string[]>(query.kp, [])}
              today={today}
            />
          )}

          {orders.length > 0 && (
            <PurchaseOrderPanel
              jobId={job.id}
              orders={orders}
              showCosts={can(user.role, "costs.view")}
              canEdit={can(user.role, "orders.edit") && job.stage !== "closed" && job.stage !== "lost"}
              problems={parse<string[]>(query.pop, [])}
            />
          )}

          {outbox.length > 0 && (
            <section className="panel span-all" id="outbox">
              <h2 className="section-title">Messages for this job</h2>
              <OutboxList
                items={outbox}
                canDecide={can(user.role, "outbox.approve")}
                back={`/jobs/${job.id}#outbox`}
                showJob={false}
              />
            </section>
          )}

          <section className="panel span-all" id="activity" data-jump="History">
            <h2 className="section-title">Activity</h2>
            <ul className="activity">
              {history.map((e, i) => (
                <li key={`${e.at.toISOString()}-${i}`}>
                  <span className="dot" aria-hidden="true" />
                  <div>
                    <span>
                      {e.from === null
                        ? "Lead created"
                        : `${STAGE_LABELS[e.from as Stage] ?? e.from} → ${STAGE_LABELS[e.to as Stage] ?? e.to}`}
                    </span>
                    <span className="muted small">
                      {" "}
                      · {when(e.at, loaded.timeZone)}
                      {e.actorName ? ` · ${e.actorName}` : ""}
                    </span>
                    {e.warnings.length > 0 && <p className="warn small">Moved with warnings: {e.warnings.join(" ")}</p>}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </Shell>
  );
}

const STAGE_ORDER = Object.keys(STAGE_LABELS) as Stage[];

/** A move to an earlier stage (like Presented back to Measured), shown as a step back, not the next step. */
function isBack(from: Stage, to: Stage): boolean {
  return to !== "lost" && STAGE_ORDER.indexOf(to) < STAGE_ORDER.indexOf(from);
}

/** What the next step is, in the words a roofer would use. */
const NEXT_ACTION: Partial<Record<Stage, string>> = {
  lead: "Measure the roof",
  needs_measurement: "Measure the roof",
  measured: "Build the quote",
  presented: "Get the homeowner's choice and mark it Sold",
  sold: "Collect the deposit",
  claim_filed: "Meet the adjuster or get the scope",
  adjuster_meeting: "Get the insurance scope",
  scope_received: "Get it ready to schedule",
  supplement: "Get it ready to schedule",
  ready: "Set the crew and install date",
  scheduled: "Start the install",
  in_progress: "Finish the install",
  complete: "Send the invoice",
  invoiced: "Collect the final payment and close",
  depreciation_release: "Collect the depreciation and close",
};

const MOVE_LABEL: Partial<Record<Stage, string>> = {
  needs_measurement: "Ready to measure",
  measured: "Mark measured",
  presented: "Mark presented",
  sold: "Mark Sold",
  ready: "Ready to schedule",
  scheduled: "Mark scheduled",
  in_progress: "Start the install",
  complete: "Mark the install complete",
  invoiced: "Mark invoiced",
  claim_filed: "Claim filed",
  scope_received: "Scope received",
  closed: "Close the job",
  depreciation_release: "Waiting on depreciation",
};

/** Things that move the job on by themselves, so nobody hunts for a Move button. */
const AUTO_NOTE: Partial<Record<Stage, string>> = {
  lead: "Adding and checking the measurement moves the job along by itself.",
  needs_measurement: "Adding and checking the measurement moves the job along by itself.",
  measured: "Building the quote moves the job to Presented by itself.",
  presented: "Use Save and mark Sold in the Homeowner's choice box, and it's sold in one tap.",
  sold: "Recording the deposit moves a retail job to Ready to schedule by itself.",
  ready: "Assigning the crew moves the job to Scheduled once the install date and supplier are set.",
};

type Requirement = { label: string; done: boolean; warnOnly?: boolean; fix?: { href: string; label: string } };

/** Restoration put-back wording for the same stages. */
const RESTORATION_NEXT_ACTION: Partial<Record<Stage, string>> = {
  lead: "Start the estimate: scan the rooms with the scanner app",
  needs_measurement: "Scan the rooms with the scanner app for the estimate",
  measured: "Pick the work in each room",
  presented: "Get the work authorization signed",
  sold: "Enter the claim and send the estimate to the adjuster",
  ready: "Build the work schedule",
  scheduled: "Start the work",
  in_progress: "Finish the work and do the final walkthrough",
};
const RESTORATION_MOVE_LABEL: Partial<Record<Stage, string>> = {
  needs_measurement: "Start the estimate",
  measured: "Rooms scanned",
  presented: "Estimate done",
  sold: "Authorization signed",
  in_progress: "Start the work",
  complete: "Mark the work complete",
};
const RESTORATION_AUTO_NOTE: Partial<Record<Stage, string>> = {
  lead: "Send rooms from the scanner app, then move the job along.",
  needs_measurement: "Send rooms from the scanner app, then move the job along.",
};

/** The big button's words when it takes you to where the work is done. */
const GO_LABEL: Record<string, string> = {
  "#measurement": "Go to the roof measurement",
  "#rooms": "Go to the rooms",
  "#authorization": "Go to the work authorization",
  "#schedule": "Go to the work schedule",
  "#quote": "Go to the quote",
  "#choice": "Go to the homeowner's choice",
  "#agreement": "Go to the agreement",
  "#payments": "Go to payments",
  "#install": "Go to install and crew",
  "#claim": "Go to the claim",
};

/** Everything a step needs, ticked off or not, with where to go to finish each one. */
function requirementsFor(
  to: Stage,
  j: JobSnapshot,
  o: {
    depositRate: number;
    insuranceBlocking: boolean;
    agreementRequired: boolean;
    agreementSigned: boolean;
    today: string;
  },
): Requirement[] {
  const cents = (c: number) => formatDollars(c);
  if (j.division === "restoration") {
    switch (to) {
      case "measured":
        return [
          {
            label: "At least one room scanned",
            done: (j.roomsScanned ?? 0) > 0,
            fix: { href: "#rooms", label: "See rooms" },
          },
        ];
      case "presented":
        return [
          {
            label: "Work picked so there's an estimate",
            done: j.estimatePriced === true,
            fix: { href: "#rooms", label: "See rooms" },
          },
        ];
      case "sold":
        return [
          {
            label: "Work authorization signed date",
            done: j.contractSigned,
            fix: { href: "#authorization", label: "Enter it" },
          },
          { label: "Contract price", done: j.priceCents !== null, fix: { href: "#authorization", label: "Enter it" } },
        ];
      case "scheduled":
        return [
          {
            label: "Work schedule added",
            done: (j.workDaysScheduled ?? 0) > 0,
            fix: { href: "#schedule", label: "Add days" },
          },
        ];
      default:
        break;
    }
  }
  switch (to) {
    case "needs_measurement":
      return [];
    case "measured":
      return [
        { label: "Roof measurement added", done: j.hasMeasurement, fix: { href: "#measurement", label: "Add it" } },
        {
          label: "Office checked the measurement",
          done: j.measurementChecked,
          fix: { href: "#measurement", label: "Check it" },
        },
      ];
    case "presented":
      return [{ label: "Quote built", done: j.hasQuote, fix: { href: "#quote", label: "Build it" } }];
    case "sold":
      return [
        {
          label: "Shingle option picked",
          done: j.selectedOptionKey !== null,
          fix: { href: "#choice", label: "Pick it" },
        },
        { label: "Shingle color picked", done: j.colorsChosen, fix: { href: "#choice", label: "Pick it" } },
        {
          label: j.contractSigned ? "Contract signed date" : "Contract signed date (today, if you leave it blank)",
          done: j.contractSigned,
          fix: { href: "#choice", label: "Enter it" },
        },
        ...(o.agreementRequired
          ? [
              {
                label: "Homeowner signed the agreement",
                done: o.agreementSigned,
                fix: { href: "#agreement", label: "Sign it" },
              },
            ]
          : []),
      ];
    case "ready": {
      if (j.track === "retail") {
        const need = requiredDepositCents(j, { depositRate: o.depositRate });
        return [
          {
            label: Number.isFinite(need)
              ? `${Math.round(o.depositRate * 100)}% deposit (${cents(need)}) recorded`
              : "Contract price set",
            done: j.depositVerifiedCents >= need,
            fix: { href: "#payments", label: "Record it" },
          },
        ];
      }
      const gate = new Set(insuranceGateProblems(j, o.today));
      const items: [string, string][] = [
        ["Contract signed and the cancellation window closed", "Enter the date the contract was signed."],
        ["Funding confirmed", "Funding isn't confirmed."],
        ["Deductible collected or scheduled", "The deductible isn't collected or scheduled (never waived)."],
        ["Must-have supplements sent", "Must-have supplements haven't been sent."],
        ["Colors picked", "Selections aren't made."],
      ];
      return items.map(([label, problem]) => {
        const missing =
          gate.has(problem) ||
          (problem.startsWith("Enter the date") && [...gate].some((g) => g.startsWith("The cancellation window")));
        return {
          label,
          done: !missing,
          warnOnly: missing && !o.insuranceBlocking,
          fix: { href: "#claim", label: "Open claim" },
        };
      });
    }
    case "scheduled":
      return [
        { label: "Install date set", done: j.installDate !== null, fix: { href: "#install", label: "Set it" } },
        { label: "Crew assigned", done: j.crewAssigned, fix: { href: "#install", label: "Assign" } },
        { label: "Supplier on the order", done: j.supplierAssigned, fix: { href: "#install", label: "Set it" } },
      ];
    case "claim_filed":
      return [
        {
          label: "Carrier and claim number entered",
          done: j.claimEntered !== false,
          fix: { href: "#claim", label: "Enter them" },
        },
      ];
    case "complete": {
      const done = j.crewStepsDone ?? 0;
      return [
        {
          label: `Crew checked off ${done} of ${j.crewStepsTotal ?? CREW_STEP_COUNT} install steps`,
          done: done >= (j.crewStepsTotal ?? CREW_STEP_COUNT),
          warnOnly: done < (j.crewStepsTotal ?? CREW_STEP_COUNT),
        },
      ];
    }
    case "closed": {
      const owed = balanceCents(j);
      const extra = (j.paidCents ?? 0) - (j.priceCents ?? 0);
      return [
        {
          label: owed > 0 ? `${cents(owed)} still owed` : "Paid in full",
          done: owed === 0,
          fix: { href: "#payments", label: "Record payment" },
        },
        ...(extra > 0
          ? [
              {
                label: `${cents(extra)} overpaid: refund it`,
                done: false,
                fix: { href: "#payments", label: "Record refund" },
              },
            ]
          : []),
      ];
    }
    default:
      return [];
  }
}
