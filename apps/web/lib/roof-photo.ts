import "server-only";
import { alignPhoto, type ScanReport } from "@reroof/roof";

type Measured = { report: ScanReport; photo: Uint8Array | null };

/** Works out how far the aerial photo sits from the laser scan, so the outline lands on the roof in the picture. */
export async function lineUpPhoto(found: Measured): Promise<Measured> {
  const [biggest] = [...found.report.buildings].sort((a, b) => b.roof.areaSqFt - a.roof.areaSqFt);
  if (found.photo === null || !biggest) return found;
  try {
    const { default: sharp } = await import("sharp");
    const { data, info } = await sharp(found.photo).greyscale().raw().toBuffer({ resolveWithObject: true });
    if (info.width !== info.height || info.channels !== 1) return found;
    const photoShift = alignPhoto(biggest.roof, { data, size: info.width, radius: found.report.photoRadius });
    return { ...found, report: { ...found.report, photoShift } };
  } catch {
    // A picture that can't be read never blocks the numbers.
    return found;
  }
}
