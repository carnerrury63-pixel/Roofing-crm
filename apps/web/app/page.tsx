import { can } from "@reroof/auth";
import { SuggestBox } from "@/components/suggest-box";
import { listPipeline, type PipelineJob } from "@reroof/db";
import {
  formatDollars,
  MILESTONE_LABELS,
  MILESTONES,
  milestoneOf,
  stageLabelsFor,
  type Milestone,
  type Stage,
} from "@reroof/workflow";
import { PipelineBoard } from "@/components/pipeline-board";
import { Shell } from "@/components/shell";
import { ageLabel } from "@/lib/jobs";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<Record<string, string | undefined>> };

const TRACKS = { all: "All", retail: "Retail", insurance: "Insurance" } as const;

export default async function PipelinePage({ searchParams }: Props) {
  const user = await requireUser();
  const STAGE_LABELS = stageLabelsFor(user.division);
  const params = await searchParams;
  const search = (params.q ?? "").slice(0, 100);
  const track = params.track === "retail" || params.track === "insurance" ? params.track : undefined;
  const showClosed = params.closed === "1";
  const seeAll = can(user.role, "jobs.view_all");
  const showPrices = can(user.role, "prices.view");

  const [branding, jobs] = await Promise.all([
    tenantBranding(user.tenantId),
    inDivision(user, (tx) =>
      listPipeline(tx, {
        ...(seeAll ? {} : { onlyRepId: user.userId }),
        ...(search ? { search } : {}),
        ...(track ? { track } : {}),
      }),
    ),
  ]);

  const columns = new Map<Milestone, PipelineJob[]>(MILESTONES.map((m) => [m, []]));
  for (const job of jobs) columns.get(milestoneOf(job.stage as Stage))?.push(job);
  const visible = MILESTONES.filter((m) => showClosed || (m !== "closed" && m !== "cancelled"));
  const hiddenCount = jobs.length - visible.reduce((n, m) => n + (columns.get(m)?.length ?? 0), 0);

  const link = (changes: Record<string, string | undefined>) => {
    const next = new URLSearchParams();
    const merged = { q: search || undefined, track, closed: showClosed ? "1" : undefined, ...changes };
    for (const [k, v] of Object.entries(merged)) if (v) next.set(k, v);
    const qs = next.toString();
    return qs ? `/?${qs}` : "/";
  };

  return (
    <Shell
      user={user}
      branding={branding}
      section="pipeline"
      title="Pipeline"
      actions={
        can(user.role, "jobs.edit") ? (
          <a className="btn btn-primary btn-sm" href="/jobs/new">
            New lead
          </a>
        ) : undefined
      }
    >
      <div className="toolbar">
        <form className="search" role="search" action="/">
          <SuggestBox
            name="q"
            defaultValue={search}
            placeholder="Search name, address, phone or job #"
            inputProps={{ "aria-label": "Search jobs", maxLength: 100 }}
          />
          {track && <input type="hidden" name="track" value={track} />}
          {showClosed && <input type="hidden" name="closed" value="1" />}
        </form>
        <div className="seg" role="group" aria-label="Job type">
          {(Object.keys(TRACKS) as (keyof typeof TRACKS)[]).map((k) => {
            const value = k === "all" ? undefined : k;
            return (
              <a key={k} href={link({ track: value })} aria-current={track === value ? "true" : undefined}>
                {TRACKS[k]}
              </a>
            );
          })}
        </div>
        <a className="quiet-link" href={link({ closed: showClosed ? undefined : "1" })}>
          {showClosed ? "Hide closed" : hiddenCount > 0 ? `Show closed (${hiddenCount})` : "Show closed"}
        </a>
      </div>

      {jobs.length === 0 ? (
        <div className="empty">
          <strong>{search || track ? "No jobs match" : "No jobs yet"}</strong>
          {search || track ? (
            <a href="/">Clear the search</a>
          ) : can(user.role, "jobs.edit") ? (
            <>
              Add your first lead to start the pipeline. <a href="/jobs/new">New lead</a>
            </>
          ) : (
            "Jobs assigned to you show up here."
          )}
        </div>
      ) : (
        <PipelineBoard
          canDrag={can(user.role, "jobs.edit")}
          columns={visible.map((m) => {
            const list = columns.get(m) ?? [];
            const total = list.reduce((sum, j) => sum + (j.priceCents ?? 0), 0);
            return {
              key: m,
              label: MILESTONE_LABELS[m],
              total: showPrices && total > 0 ? formatDollars(total) : null,
              cards: list.map((job) => ({
                id: job.id,
                name: job.customerName,
                address: `${job.street}, ${job.city}`,
                age: ageLabel(job.stageSince),
                stageLabel: STAGE_LABELS[job.stage as Stage],
                statusLabel: job.statusLabel,
                checklist: job.checklistTotal > 0 ? `${job.checklistDone}/${job.checklistTotal}` : null,
                track: job.track,
                jobNumber: job.jobNumber,
                price: showPrices && job.priceCents !== null ? formatDollars(job.priceCents) : null,
              })),
            };
          })}
        />
      )}
    </Shell>
  );
}
