import "server-only";
import { defaultChecklists } from "@reroof/db";
import { listRoomScans, listWorkDays, type TenantTx } from "@reroof/db";
import { estimateRooms, parseRooms, PLACEHOLDER_PRICE_BOOK } from "@reroof/interior";
import { DEFAULT_PRICING_SETTINGS } from "@reroof/pricing";
import type { GateSettings, JobSnapshot, Stage, Track } from "@reroof/workflow";

/** Today as YYYY-MM-DD in the contractor's time zone. */
export function todayIn(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/**
 * Everything the stage gates look at, read from the job. A quote counts only if it was
 * priced from the current measurement. The insurance checks aren't built yet, so they read as not done.
 */
export async function loadSnapshot(
  tx: TenantTx,
  jobId: string,
): Promise<{ snapshot: JobSnapshot; settings: GateSettings; timeZone: string } | null> {
  const row = await tx.one<{
    track: Track;
    stage: Stage;
    contract_signed_on: string | null;
    selected_option_key: string | null;
    selections: Record<string, string>;
    price_cents: number | null;
    deposit_verified_cents: number;
    crew_id: string | null;
    supplier_id: string | null;
    install_date: string | null;
    time_zone: string;
    deposit_rate: string | null;
    has_measurement: boolean;
    measurement_checked: boolean;
    has_quote: boolean;
    crew_steps: number;
    crew_total: number;
    paid_cents: string;
    claim_entered: boolean;
  }>(
    `SELECT j.track, j.stage, to_char(j.contract_signed_on, 'YYYY-MM-DD') AS contract_signed_on,
            j.selected_option_key, j.selections, j.price_cents, j.deposit_verified_cents,
            j.crew_id, j.supplier_id, to_char(j.install_date, 'YYYY-MM-DD') AS install_date,
            s.time_zone, s.pricing->>'depositRate' AS deposit_rate,
            m.id IS NOT NULL AS has_measurement, m.checked_at IS NOT NULL AS measurement_checked,
            EXISTS (SELECT 1 FROM quotes q WHERE q.job_id = j.id AND q.measurement_id = m.id) AS has_quote,
            (SELECT count(*)::int FROM job_steps st WHERE st.job_id = j.id AND st.kind = 'install'
               AND st.step IN (SELECT x->>'id' FROM jsonb_array_elements(COALESCE(
                 (SELECT cc.items FROM company_checklists cc WHERE cc.kind = 'install'), $2::jsonb)) x)) AS crew_steps,
            jsonb_array_length(COALESCE((SELECT cc.items FROM company_checklists cc WHERE cc.kind = 'install'), $2::jsonb)) AS crew_total,
            (SELECT COALESCE(sum(amount_cents), 0)::text FROM job_payments jp
              WHERE jp.job_id = j.id AND jp.voided_at IS NULL) AS paid_cents,
            EXISTS (SELECT 1 FROM job_claims jc WHERE jc.job_id = j.id AND jc.carrier_id IS NOT NULL
                     AND jc.claim_number <> '') AS claim_entered
       FROM jobs j CROSS JOIN tenant_settings s
       LEFT JOIN LATERAL (
         SELECT id, checked_at FROM roof_measurements WHERE job_id = j.id ORDER BY entered_at DESC, id DESC LIMIT 1
       ) m ON true
      WHERE j.id = $1`,
    [jobId, JSON.stringify(defaultChecklists(tx.division).install)],
  );
  if (row === null) return null;
  const depositRate = Number(row.deposit_rate);
  // Restoration moves on rooms, the estimate and the work schedule instead of the roof steps.
  const restoration =
    tx.division === "restoration"
      ? await (async () => {
          const rooms = await listRoomScans(tx, jobId);
          const parsed = parseRooms({
            rooms: rooms.map((r) => ({
              id: r.clientId,
              name: r.name,
              type: r.type,
              measurements: r.measurements,
              scopes: r.scopes,
            })),
          });
          const priced = parsed.ok && estimateRooms(parsed.rooms, PLACEHOLDER_PRICE_BOOK).lines.length > 0;
          const days = await listWorkDays(tx, jobId);
          return {
            division: "restoration" as const,
            roomsScanned: rooms.length,
            estimatePriced: priced,
            workDaysScheduled: days.filter((d) => d.status !== "cancelled").length,
          };
        })()
      : null;
  return {
    timeZone: row.time_zone,
    settings: {
      depositRate: depositRate > 0 && depositRate < 1 ? depositRate : DEFAULT_PRICING_SETTINGS.depositRate,
      insuranceGateBlocking: false,
    },
    snapshot: {
      track: row.track,
      stage: row.stage,
      hasMeasurement: row.has_measurement,
      measurementChecked: row.measurement_checked,
      hasQuote: row.has_quote,
      contractSigned: row.contract_signed_on !== null,
      signedOn: row.contract_signed_on,
      selectedOptionKey: row.selected_option_key,
      colorsChosen: Object.keys(row.selections ?? {}).length > 0,
      priceCents: row.price_cents,
      depositVerifiedCents: row.deposit_verified_cents,
      crewAssigned: row.crew_id !== null,
      supplierAssigned: row.supplier_id !== null,
      installDate: row.install_date,
      cancellationWindowEndsOn: null,
      fundingConfirmed: false,
      deductibleCollectedOrScheduled: false,
      mustHaveSupplementsSent: false,
      crewStepsDone: row.crew_steps,
      crewStepsTotal: row.crew_total,
      paidCents: Number(row.paid_cents),
      claimEntered: row.claim_entered,
      ...(restoration ?? {}),
      // No shingle colors in Restoration, so the insurance gate's "selections" line doesn't apply.
      ...(restoration ? { colorsChosen: true } : {}),
    },
  };
}

/** "3d", "5h", "just now": how long a job has sat in its stage. */
export function ageLabel(since: Date, now = new Date()): string {
  const minutes = Math.max(0, Math.floor((now.getTime() - since.getTime()) / 60_000));
  if (minutes < 60) return minutes < 2 ? "just now" : `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True when this person may work on this job: everyone with view-all, or the job's salesperson. */
export async function mayOpenJob(
  tx: TenantTx,
  user: { userId: string; canSeeAll: boolean },
  jobId: string,
): Promise<boolean> {
  if (!UUID.test(jobId)) return false;
  const row = await tx.one<{ sales_rep_id: string | null }>("SELECT sales_rep_id FROM jobs WHERE id = $1", [jobId]);
  if (row === null) return false;
  return user.canSeeAll || row.sales_rep_id === user.userId;
}
