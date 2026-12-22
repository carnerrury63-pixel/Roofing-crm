import type { SoldTerms } from "./sale.js";
import type { TenantTx } from "./tenant-db.js";

export type PipelineJob = {
  id: string;
  jobNumber: number | null;
  stage: string;
  track: "retail" | "insurance";
  customerName: string;
  street: string;
  city: string;
  state: string;
  priceCents: number | null;
  salesRepName: string | null;
  installDate: string | null;
  stageSince: Date;
  isDemo: boolean;
  /** The contractor's own status under the stage, with checklist progress. */
  statusLabel: string | null;
  checklistDone: number;
  checklistTotal: number;
};

type PipelineRow = {
  id: string;
  job_number: number | null;
  stage: string;
  track: "retail" | "insurance";
  customer_name: string;
  street: string;
  city: string;
  state: string;
  price_cents: number | null;
  sales_rep_name: string | null;
  install_date: string | null;
  stage_since: Date;
  is_demo: boolean;
  status_label: string | null;
  checklist_done: number;
  checklist_total: number;
};

const SELECT_JOB = `
  SELECT j.id, j.job_number, j.stage, j.track, c.name AS customer_name,
         p.street, p.city, p.state, j.price_cents, u.name AS sales_rep_name,
         to_char(j.install_date, 'YYYY-MM-DD') AS install_date,
         COALESCE((SELECT max(e.at) FROM stage_events e WHERE e.job_id = j.id), j.created_at) AS stage_since,
         j.is_demo, ws.label AS status_label,
         COALESCE(cardinality(ws.checklist), 0) AS checklist_total,
         (SELECT count(*)::int FROM job_checklist_marks cm
           WHERE cm.job_id = j.id AND cm.status_id = ws.id AND cm.item = ANY (ws.checklist)) AS checklist_done
    FROM jobs j
    LEFT JOIN workflow_statuses ws ON ws.id = j.status_id AND ws.active
    JOIN customers c ON c.id = j.customer_id
    JOIN properties p ON p.id = j.property_id
    LEFT JOIN users u ON u.id = j.sales_rep_id`;

function toJob(r: PipelineRow): PipelineJob {
  return {
    id: r.id,
    jobNumber: r.job_number,
    stage: r.stage,
    track: r.track,
    customerName: r.customer_name,
    street: r.street,
    city: r.city,
    state: r.state,
    priceCents: r.price_cents,
    salesRepName: r.sales_rep_name,
    installDate: r.install_date,
    stageSince: r.stage_since,
    isDemo: r.is_demo,
    statusLabel: r.status_label,
    checklistDone: r.checklist_done,
    checklistTotal: r.checklist_total,
  };
}

/**
 * Jobs for the pipeline, newest activity first. `onlyRepId` limits it to one salesperson's
 * jobs (sales roles see only their own). `search` matches name, street, city or job number.
 */
export async function listPipeline(
  tx: TenantTx,
  options: { onlyRepId?: string; search?: string; track?: "retail" | "insurance"; limit?: number } = {},
): Promise<PipelineJob[]> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (options.onlyRepId) {
    params.push(options.onlyRepId);
    where.push(`j.sales_rep_id = $${params.length}`);
  }
  if (options.track) {
    params.push(options.track);
    where.push(`j.track = $${params.length}`);
  }
  const search = options.search?.trim();
  if (search) {
    params.push(`%${search.replace(/[\\%_]/g, (m) => `\\${m}`)}%`);
    const n = params.length;
    where.push(`(c.name ILIKE $${n} OR p.street ILIKE $${n} OR p.city ILIKE $${n} OR j.job_number::text ILIKE $${n})`);
  }
  params.push(Math.min(Math.max(options.limit ?? 500, 1), 1000));
  const rows = await tx.query<PipelineRow>(
    `${SELECT_JOB} ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
     ORDER BY stage_since DESC LIMIT $${params.length}`,
    params,
  );
  return rows.map(toJob);
}

export type JobDetail = PipelineJob & {
  customerId: string;
  customerEmail: string | null;
  customerPhone: string | null;
  customerLocale: "en" | "es";
  zip: string;
  source: string;
  salesRepId: string | null;
  createdAt: Date;
  /** Set when the job sold at a price other than the quote. */
  soldTerms: SoldTerms | null;
  /** The price it sold at, before change orders. */
  basePriceCents: number | null;
};

export async function getJob(tx: TenantTx, jobId: string): Promise<JobDetail | null> {
  const row = await tx.one<
    PipelineRow & {
      customer_id: string;
      email: string | null;
      phone: string | null;
      locale: "en" | "es";
      zip: string;
      source: string;
      sales_rep_id: string | null;
      created_at: Date;
      sold_terms: SoldTerms | null;
      base_price_cents: number | null;
    }
  >(
    `SELECT q.*, c.email, c.phone, c.locale, p.zip, j.source, j.sales_rep_id, j.customer_id, j.created_at, j.sold_terms, j.base_price_cents
       FROM (${SELECT_JOB} WHERE j.id = $1) q
       JOIN jobs j ON j.id = q.id
       JOIN customers c ON c.id = j.customer_id
       JOIN properties p ON p.id = j.property_id`,
    [jobId],
  );
  if (row === null) return null;
  return {
    ...toJob(row),
    customerId: row.customer_id,
    customerEmail: row.email,
    customerPhone: row.phone,
    customerLocale: row.locale,
    zip: row.zip,
    source: row.source,
    salesRepId: row.sales_rep_id,
    createdAt: row.created_at,
    soldTerms: row.sold_terms,
    basePriceCents: row.base_price_cents,
  };
}

export type StageEvent = { from: string | null; to: string; at: Date; actorName: string | null; warnings: string[] };

export async function jobHistory(tx: TenantTx, jobId: string): Promise<StageEvent[]> {
  const rows = await tx.query<{
    from_stage: string | null;
    to_stage: string;
    at: Date;
    actor_name: string | null;
    warnings: string[];
  }>(
    `SELECT e.from_stage, e.to_stage, e.at, u.name AS actor_name, e.warnings
       FROM stage_events e LEFT JOIN users u ON u.id = e.actor_user_id
      WHERE e.job_id = $1 ORDER BY e.at DESC, e.id DESC`,
    [jobId],
  );
  return rows.map((r) => ({
    from: r.from_stage,
    to: r.to_stage,
    at: r.at,
    actorName: r.actor_name,
    warnings: r.warnings,
  }));
}

export type JobSuggestion = {
  jobId: string;
  jobNumber: number | null;
  customerName: string;
  phone: string | null;
  email: string | null;
  street: string;
  city: string;
  state: string;
  zip: string;
  stage: string;
};

/**
 * Up to 8 jobs matching what's been typed so far (name, street, city, phone or job number), for the
 * drop-down under search boxes. Closest matches first; sales roles only get their own jobs.
 */
export async function suggestJobs(
  tx: TenantTx,
  input: { term: string; onlyRepId?: string; limit?: number },
): Promise<JobSuggestion[]> {
  const term = input.term.trim().slice(0, 100);
  if (term.length < 2) return [];
  const like = `%${term.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  const starts = `${term.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
  const digits = term.replace(/\D/g, "");
  const rows = await tx.query<{
    id: string;
    job_number: number | null;
    name: string;
    phone: string | null;
    email: string | null;
    street: string;
    city: string;
    state: string;
    zip: string;
    stage: string;
  }>(
    `SELECT j.id, j.job_number, c.name, c.phone, c.email, p.street, p.city, p.state, p.zip, j.stage
       FROM jobs j JOIN customers c ON c.id = j.customer_id JOIN properties p ON p.id = j.property_id
      WHERE (c.name ILIKE $1 OR p.street ILIKE $1 OR p.city ILIKE $1 OR j.job_number::text ILIKE $1
             OR ($3 <> '' AND length($3) >= 4 AND c.phone LIKE '%' || $3 || '%'))
        AND ($4::uuid IS NULL OR j.sales_rep_id = $4)
      ORDER BY (c.name ILIKE $2 OR p.street ILIKE $2) DESC, (j.stage IN ('closed', 'lost')), j.updated_at DESC
      LIMIT $5`,
    [like, starts, digits, input.onlyRepId ?? null, Math.min(input.limit ?? 8, 20)],
  );
  return rows.map((r) => ({
    jobId: r.id,
    jobNumber: r.job_number,
    customerName: r.name,
    phone: r.phone,
    email: r.email,
    street: r.street,
    city: r.city,
    state: r.state,
    zip: r.zip,
    stage: r.stage,
  }));
}
