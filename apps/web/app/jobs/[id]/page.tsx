import { notFound } from "next/navigation";
import { can } from "@reroof/auth";
import {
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
  listOutbox,
  listRoomScans,
  listChangeOrders,
  currentAgreement,
  listDocumentTemplates,
  listJobDocuments,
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
  type Milestone,
  type Stage,
  OVERRIDABLE_STAGES,
  OVERRIDE_REASON_MIN,
  quoteGoodThrough,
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
  DocumentsPanel,
  PurchaseOrderPanel,
  QuotePanel,
} from "@/components/job-panels";
import { FieldCamUpload } from "@/components/fieldcam";
import { JobJump } from "@/components/job-jump";
import { RoomPanel } from "@/components/room-panel";
import { Shell } from "@/components/shell";
import { loadSnapshot, todayIn } from "@/lib/jobs";
import { inDivision, pageOrigin, requireUser, tenantBranding } from "@/lib/server";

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
  const origin = await pageOrigin();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const query = await searchParams;

  const data = await inDivision(user, async (tx) => {
    const job = await getJob(tx, id);
    if (job === null) return null;
    if (!can(user.role, "jobs.view_all") && job.salesRepId !== user.userId) return null;
    const history = await jobHistory(tx, id);
    const loaded = await loadSnapshot(tx, id);
    const measurement = await currentMeasurement(tx, id);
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
    const docTemplates = can(user.role, "jobs.edit") ? await listDocumentTemplates(tx) : [];
    const field = await fieldActivity(tx, id);
    const invoice = await currentInvoice(tx, id);
    const status = await jobStatus(tx, id);
    const photos = await listJobPhotos(tx, id);
    const costing = can(user.role, "costs.view") ? await jobCosting(tx, id) : null;
    const insurance =
      job.track === "insurance"
        ? {
            claim: await getClaim(tx, id),
            carriers: await listCarriers(tx),
            certificate: await currentCertificate(tx, id),
            certificateProblems: await certificateProblems(tx, id),
          }
        : null;
    const rooms = user.division === "restoration" ? await listRoomScans(tx, id) : [];
    return {
      job,
      history,
      loaded,
      measurement,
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
      docTemplates,
      field,
      invoice,
      status,
      photos,
      insurance,
      costing,
      payments,
      changeOrders,
      rules,
      rooms,
    };
  });
  if (data === null || data.loaded === null) notFound();
  const {
    job,
    history,
    loaded,
    measurement,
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
    docTemplates,
    payments,
    changeOrders,
    rules,
    field,
    invoice,
    status,
    photos,
    insurance,
    costing,
    rooms,
  } = data;
  const branding = await tenantBranding(user.tenantId);

  const stage = job.stage as Stage;
  const current = milestoneOf(stage);
  const today = todayIn(loaded.timeZone);
  const editable = can(user.role, "jobs.edit");
  const moves = nextStages({ track: job.track, stage })
    .filter((s) => s !== "lost")
    .map((s) => ({ stage: s, check: canMove(loaded.snapshot, s, loaded.settings, today) }));
  const canLose = nextStages({ track: job.track, stage }).includes("lost");
  const canOverride = rules.overrideRoles.includes(user.role);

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
      {query.m === "checked" && <p className="notice notice-ok">Measurement checked. You can build the quote.</p>}
      {query.m === "quoted" && <p className="notice notice-ok">Quote built.</p>}
      {query.m === "room_removed" && <p className="notice notice-ok">Room taken off the estimate.</p>}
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

      <JobJump />

      <div className="job-grid">
        <section className="panel" id="next" data-jump="Next steps">
          <h2 className="section-title">Next steps</h2>
          {moves.length === 0 ? (
            <p className="muted">This job is {stage === "lost" ? "cancelled" : "closed"}. Nothing left to do.</p>
          ) : (
            <ul className="steps">
              {moves.map(({ stage: to, check }) => (
                <li key={to} className="step">
                  <div className="step-text">
                    <strong>
                      {isBack(stage, to) ? "Back to" : "Move to"} {STAGE_LABELS[to]}
                    </strong>
                    {check.ok ? (
                      <span className="muted small">
                        {check.warnings.length > 0 ? `Allowed, with ${check.warnings.length} warning(s)` : "Ready"}
                      </span>
                    ) : (
                      <>
                        <ul className="tight muted small">
                          {check.problems.map((p) => (
                            <li key={p}>{p}</li>
                          ))}
                        </ul>
                        {to === "sold" && (
                          <a className="small" href="#choice">
                            Fill these in under Homeowner&apos;s choice, then tap Save choice
                          </a>
                        )}
                        {(to === "ready" || to === "closed") &&
                          check.problems.some((p) => /deposit|owed|payment/i.test(p)) && (
                            <a className="btn btn-sm btn-primary step-fix" href="#payments">
                              {to === "ready" ? "Record the deposit" : "Record the final payment"}
                            </a>
                          )}
                        {to === "scheduled" && (
                          <a className="btn btn-sm btn-primary step-fix" href="#install">
                            Set the crew and install date
                          </a>
                        )}
                        {to === "claim_filed" && (
                          <a className="btn btn-sm btn-primary step-fix" href="#claim">
                            Enter the claim
                          </a>
                        )}
                        {editable &&
                          canOverride &&
                          OVERRIDABLE_STAGES.has(to) &&
                          rules.overridableStages.includes(to) && (
                            <details className="override">
                              <summary>Override (owner or manager)</summary>
                              <form method="post" action={`/api/jobs/${job.id}/move`} className="override-form">
                                <input type="hidden" name="from" value={stage} />
                                <input type="hidden" name="to" value={to} />
                                <label>
                                  Why is it OK to skip this?
                                  <textarea
                                    name="override"
                                    required
                                    minLength={OVERRIDE_REASON_MIN}
                                    maxLength={300}
                                    rows={2}
                                    placeholder={
                                      to === "closed"
                                        ? "Example: Homeowner disputed $250; owner agreed to write it off."
                                        : "Example: Financing approved; deposit comes with the first draw."
                                    }
                                  />
                                </label>
                                <button className="btn btn-sm" type="submit">
                                  Move to {STAGE_LABELS[to]} anyway
                                </button>
                              </form>
                            </details>
                          )}
                      </>
                    )}
                  </div>
                  {editable && (
                    <form method="post" action={`/api/jobs/${job.id}/move`}>
                      <input type="hidden" name="from" value={stage} />
                      <input type="hidden" name="to" value={to} />
                      <button
                        className={`btn btn-sm ${isBack(stage, to) ? "btn-quiet" : "btn-primary"}`}
                        type="submit"
                        disabled={!check.ok}
                      >
                        {isBack(stage, to) ? "Go back" : "Move"}
                      </button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          )}
          {editable && canLose && (
            <details className="lose">
              <summary>Mark as lost</summary>
              <form method="post" action={`/api/jobs/${job.id}/move`} className="lose-form">
                <input type="hidden" name="from" value={stage} />
                <input type="hidden" name="to" value="lost" />
                <span className="muted small">A lost job can&apos;t be reopened.</span>
                <button className="btn btn-sm btn-danger" type="submit">
                  Yes, mark as lost
                </button>
              </form>
            </details>
          )}
        </section>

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
            />
          </>
        ) : (
          <RoomPanel
            jobId={job.id}
            rooms={rooms}
            editable={editable && stage !== "lost" && stage !== "closed"}
            showPrices={can(user.role, "prices.view")}
            canSetUp={can(user.role, "settings.manage")}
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

        {can(user.role, "prices.view") && quote !== null && (beforeSale || agreement !== null) && stage !== "lost" && (
          <AgreementPanel
            jobId={job.id}
            agreement={agreement}
            canPrepare={beforeSale && editable && can(user.role, "quotes.create")}
            canVoid={beforeSale && rules.creditRoles.includes(user.role)}
            ready={choice?.selected_option_key != null && job.priceCents !== null && Boolean(choice?.selections?.field)}
            required={rules.requireAgreement}
            problems={parse<string[]>(query.agp, [])}
            timeZone={loaded.timeZone}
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
        {!beforeSale && stage !== "lost" && (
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
    </Shell>
  );
}

const STAGE_ORDER = Object.keys(STAGE_LABELS) as Stage[];

/** A move to an earlier stage (like Presented back to Measured), shown as a step back, not the next step. */
function isBack(from: Stage, to: Stage): boolean {
  return to !== "lost" && STAGE_ORDER.indexOf(to) < STAGE_ORDER.indexOf(from);
}
