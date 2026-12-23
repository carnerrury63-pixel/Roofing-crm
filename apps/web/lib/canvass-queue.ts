import type { DoorOutcome, LeftInfo } from "@reroof/workflow";

/** A door visit on its way to the server. It's written to the phone first and only leaves once the server has it. */
export type QueuedVisit = {
  id: string;
  door: { address: string; city: string; state: string; zip: string; latitude: number; longitude: number };
  outcome: DoorOutcome;
  leftInfo?: LeftInfo;
  note?: string;
  followUpOn?: string;
  happenedAt: string;
  position?: { latitude: number; longitude: number; accuracyM: number };
  /** Why the server wouldn't take it. It stays here until the person removes it. */
  refused?: string;
};

const PAGE = 50;

/** One person's unsent doors in one company, kept on the phone through dropped signal and closing the app. */
export class VisitQueue {
  private readonly key: string;
  /** Used only when the phone won't let the app store anything; those would be lost if the app closes. */
  private memory: QueuedVisit[] | null = null;
  private sending: Promise<string | null> | null = null;

  constructor(
    tenantId: string,
    userId: string,
    private readonly changed: () => void,
  ) {
    this.key = `canvass:v1:${tenantId}:${userId}`;
  }

  get stored(): boolean {
    return this.memory === null;
  }

  all(): QueuedVisit[] {
    if (this.memory) return this.memory;
    try {
      const v: unknown = JSON.parse(localStorage.getItem(this.key) ?? "[]");
      return Array.isArray(v) ? (v as QueuedVisit[]) : [];
    } catch {
      return [];
    }
  }

  private write(list: QueuedVisit[]) {
    try {
      localStorage.setItem(this.key, JSON.stringify(list));
      this.memory = null;
    } catch {
      this.memory = list;
    }
    this.changed();
  }

  add(v: QueuedVisit) {
    this.write([...this.all(), v]);
  }

  /** Only for ones the server refused, and only when the person says so. */
  drop(id: string) {
    this.write(this.all().filter((v) => v.id !== id || !v.refused));
  }

  /** Sends everything waiting. Resolves to null when it's all in, or why it isn't. */
  send(): Promise<string | null> {
    this.sending ??= this.sendAll().finally(() => {
      this.sending = null;
    });
    return this.sending;
  }

  private async sendAll(): Promise<string | null> {
    for (;;) {
      const batch = this.all()
        .filter((v) => !v.refused)
        .slice(0, PAGE);
      if (batch.length === 0) return null;
      let res: Response;
      try {
        res = await fetch("/api/canvass/visits", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ visits: batch }),
        });
      } catch {
        return "No signal. Your doors are saved on this phone and will send by themselves.";
      }
      const body = (await res.json().catch(() => null)) as {
        results?: { id: string; ok: boolean; problem?: string }[];
        error?: string;
      } | null;
      if (!res.ok || !body?.results) return body?.error ?? "The server didn't answer. We'll keep trying.";
      const answers = new Map(body.results.map((r) => [r.id, r]));
      if (!batch.some((v) => answers.has(v.id))) return "The server didn't answer. We'll keep trying.";
      // Read again: more doors may have been added while this was on its way.
      this.write(
        this.all().flatMap((v) => {
          const a = answers.get(v.id);
          if (!a || v.refused) return [v];
          return a.ok ? [] : [{ ...v, refused: a.problem ?? "This couldn't be saved." }];
        }),
      );
    }
  }
}
