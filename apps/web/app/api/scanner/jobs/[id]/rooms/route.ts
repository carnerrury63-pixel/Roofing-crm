import { estimateRooms, parseRooms, PLACEHOLDER_PRICE_BOOK } from "@reroof/interior";
import { listRoomScans, saveRoomScans } from "@reroof/db";
import { friendlyError } from "@/lib/server";
import { inRestoration, NOT_SIGNED_IN, scannerAuth, scannerJson } from "@/lib/scanner";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The scanner app sends rooms for a job. Answers with the job's new estimate total. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await scannerAuth(request);
  if (auth === null) return NOT_SIGNED_IN();
  const { id } = await params;
  if (!UUID.test(id)) return scannerJson({ error: "That job wasn't found." }, 404);

  const text = await request.text();
  if (text.length > 1_000_000) return scannerJson({ error: "That's too much to send at once." }, 413);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return scannerJson({ error: "The scan couldn't be read." }, 400);
  }
  const parsed = parseRooms(body);
  if (!parsed.ok) return scannerJson({ error: parsed.error }, 422);

  try {
    const result = await inRestoration(auth, async (tx) => {
      await saveRoomScans(tx, {
        jobId: id,
        apiKeyId: auth.keyId,
        rooms: parsed.rooms.map((r) => ({
          clientId: r.clientId,
          name: r.name,
          type: r.type,
          measurements: r.measurements,
          scopes: r.scopes,
        })),
      });
      return listRoomScans(tx, id);
    });
    // Price every room on the job, not just the ones just sent.
    const all = parseRooms({
      rooms: result.map((r) => ({
        id: r.clientId,
        name: r.name,
        type: r.type,
        measurements: r.measurements,
        scopes: r.scopes,
      })),
    });
    const estimate = all.ok ? estimateRooms(all.rooms, PLACEHOLDER_PRICE_BOOK) : null;
    return scannerJson({
      roomCount: result.length,
      total: estimate ? estimate.totalCents / 100 : 0,
      warnings: estimate?.warnings ?? [],
    });
  } catch (e) {
    return scannerJson({ error: friendlyError(e, "The rooms couldn't be saved. Try again.") }, 422);
  }
}
