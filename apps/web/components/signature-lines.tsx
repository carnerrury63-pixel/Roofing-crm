/** The small lines under a signature: when, where and from what device it was signed. */
export function SignatureLines({ lines }: { lines: string[] | undefined }) {
  if (!lines?.length) return null;
  return (
    <p className="sig-lines">
      {lines.map((l) => (
        <span key={l}>{l}</span>
      ))}
    </p>
  );
}
