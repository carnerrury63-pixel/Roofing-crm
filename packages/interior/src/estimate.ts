import type { PriceBook } from "./price-book.js";
import { takeoffRoom } from "./takeoff.js";
import { TRADES, type EstimateLine, type InteriorEstimate, type RoomInput, type Trade } from "./types.js";

/** Prices every scanned room against a price book. All money is whole cents. */
export function estimateRooms(rooms: readonly RoomInput[], book: PriceBook): InteriorEstimate {
  const warnings: string[] = [];
  const lines: EstimateLine[] = [];

  for (const room of rooms) {
    const t = takeoffRoom(room, book.factors);
    warnings.push(...t.warnings);
    for (const line of t.lines) {
      const item = book.items[line.sku];
      if (item === undefined) {
        warnings.push(`The price book has no ${line.sku}, so that line in ${line.roomName} was left out.`);
        continue;
      }
      const materialCents = Math.round(item.materialCents * line.qty);
      const laborCents = Math.round(item.laborCents * line.qty);
      lines.push({
        ...line,
        description: item.description,
        unit: item.unit,
        materialCents,
        laborCents,
        totalCents: Math.round((materialCents + laborCents) * (1 + book.markupPct / 100)),
      });
    }
  }

  const sum = (pick: (l: EstimateLine) => number) => lines.reduce((s, l) => s + pick(l), 0);
  const materialCents = sum((l) => l.materialCents);
  const laborCents = sum((l) => l.laborCents);
  const totalCents = sum((l) => l.totalCents);

  const byTrade = Object.fromEntries(TRADES.map((t) => [t, 0])) as Record<Trade, number>;
  const roomTotals = new Map<string, number>();
  for (const l of lines) {
    byTrade[l.trade] += l.totalCents;
    roomTotals.set(l.roomId, (roomTotals.get(l.roomId) ?? 0) + l.totalCents);
  }
  if (book.placeholder && lines.length > 0) {
    warnings.unshift(
      "Sample prices: the quantities are real, the dollar amounts are not. Load your Restoration prices before quoting.",
    );
  }

  return {
    lines,
    materialCents,
    laborCents,
    markupCents: totalCents - materialCents - laborCents,
    totalCents,
    byTrade,
    byRoom: rooms.map((r) => ({ roomId: r.clientId, roomName: r.name, totalCents: roomTotals.get(r.clientId) ?? 0 })),
    warnings,
    placeholderPricing: book.placeholder,
  };
}
