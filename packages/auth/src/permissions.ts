export type Role = "owner" | "manager" | "sales" | "production" | "office" | "crew";

export const ROLES: readonly Role[] = ["owner", "manager", "sales", "production", "office", "crew"];

export const ROLE_LABELS: Record<Role, string> = {
  owner: "Owner",
  manager: "Manager",
  sales: "Sales rep",
  production: "Production",
  office: "Office",
  crew: "Crew",
};

/** Everything the app checks. Screens and APIs ask for one of these, never for a role name. */
export type Permission =
  | "jobs.view_all" // every job in the company
  | "jobs.view_own" // jobs assigned to me (sales: my leads; crew: my crew assignments)
  | "jobs.edit"
  | "jobs.progress" // check off steps, add notes, report issues
  | "photos.add"
  | "prices.view" // selling prices on quotes
  | "costs.view" // costs, margin, commission
  | "quotes.create"
  | "orders.edit" // supplier POs and labor orders
  | "schedule.manage" // install calendar, crew assignments by day
  | "outbox.approve" // approve drafts that wait for approval
  | "books.view"
  | "books.edit"
  | "commissions.view_all"
  | "commissions.view_own"
  | "settings.manage" // branding, markets, tax, price lists, send switches
  | "users.manage" // invite, change roles, disable
  | "crew.manage" // invite crew members, set up crews
  | "tracking.view" // live map, routes and time on site
  | "canvass.use" // knock doors, see the map and leaderboard
  | "canvass.manage" // territories, everyone's follow-ups, clear a do-not-knock
  | "visits.check_in"; // clock in, check in and out at jobs (project managers)

const ALL: readonly Permission[] = [
  "jobs.view_all",
  "jobs.view_own",
  "jobs.edit",
  "jobs.progress",
  "photos.add",
  "prices.view",
  "costs.view",
  "quotes.create",
  "orders.edit",
  "schedule.manage",
  "outbox.approve",
  "books.view",
  "books.edit",
  "commissions.view_all",
  "commissions.view_own",
  "settings.manage",
  "users.manage",
  "crew.manage",
  "tracking.view",
  "canvass.use",
  "canvass.manage",
  "visits.check_in",
];

const MATRIX: Record<Role, readonly Permission[]> = {
  owner: ALL,
  manager: ALL.filter((p) => p !== "settings.manage" && p !== "users.manage"),
  sales: [
    "jobs.view_own",
    "jobs.edit",
    "photos.add",
    "prices.view",
    "quotes.create",
    "commissions.view_own",
    "canvass.use",
  ],
  production: [
    "jobs.view_all",
    "jobs.edit",
    "jobs.progress",
    "photos.add",
    "orders.edit",
    "schedule.manage",
    "outbox.approve",
    "crew.manage",
    "tracking.view",
    "visits.check_in",
  ],
  office: [
    "jobs.view_all",
    "jobs.edit",
    "photos.add",
    "prices.view",
    "orders.edit",
    "schedule.manage",
    "outbox.approve",
    "books.view",
    "books.edit",
    "tracking.view",
  ],
  // Crew never see prices, costs, other jobs or the back office.
  crew: ["jobs.view_own", "jobs.progress", "photos.add"],
};

export function can(role: Role, permission: Permission): boolean {
  return MATRIX[role].includes(permission);
}

export function permissionsFor(role: Role): readonly Permission[] {
  return MATRIX[role];
}

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

export class PermissionError extends Error {
  override readonly name = "PermissionError";
  constructor(readonly permission: Permission) {
    super("You don't have access to this. Ask your owner or manager.");
  }
}

export function requirePermission(role: Role, permission: Permission): void {
  if (!can(role, permission)) throw new PermissionError(permission);
}
