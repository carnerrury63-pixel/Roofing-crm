import "server-only";
import type { TenantTx } from "@reroof/db";
import { DEFAULT_PRICING_SETTINGS } from "@reroof/pricing";
import type { GateSettings, JobSnapshot, Stage, Track } from "@reroof/workflow";

/** Today as YYYY-MM-DD in the contractor's time zone. */
export function todayIn(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/**
 * Everything the stage gates look at, read from the job. Measurements, quotes and the
 * insurance checks aren't built yet, so those read as not done and their gates stay shut.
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
  }>(
    `SELECT j.track, j.stage, to_char(j.contract_signed_on, 'YYYY-MM-DD') AS contract_signed_on,
            j.selected_option_key, j.selections, j.price_cents, j.deposit_verified_cents,
            j.crew_id, j.supplier_id, to_char(j.install_date, 'YYYY-MM-DD') AS install_date,
            s.time_zone, s.pricing->>'depositRate' AS deposit_rate
       FROM jobs j CROSS JOIN tenant_settings s WHERE j.id = $1`,
    [jobId],
  );
  if (row === null) return null;
  const depositRate = Number(row.deposit_rate);
  return {
    timeZone: row.time_zone,
    settings: {
      depositRate: depositRate > 0 && depositRate < 1 ? depositRate : DEFAULT_PRICING_SETTINGS.depositRate,
      insuranceGateBlocking: false,
    },
    snapshot: {
      track: row.track,
      stage: row.stage,
      hasMeasurement: false,
      measurementChecked: false,
      hasQuote: false,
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
