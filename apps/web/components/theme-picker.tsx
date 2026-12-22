const CHOICES = [
  {
    value: "auto",
    label: "Match my phone",
    note: "Gray when your phone is in light mode, Dark when it's in dark mode.",
  },
  { value: "light", label: "Light", note: "White background." },
  { value: "gray", label: "Gray", note: "Mid charcoal gray background." },
  { value: "dark", label: "Dark", note: "Midnight navy background." },
] as const;

/** The Light / Gray / Dark choice, as radio buttons named "theme". */
export function ThemePicker({ current = "auto", legend }: { current?: string; legend?: string }) {
  return (
    <fieldset className="theme-pick">
      <legend className={legend ? "theme-legend" : "sr-only"}>{legend ?? "Appearance"}</legend>
      {CHOICES.map((c) => (
        <label key={c.value} className="theme-option">
          <input type="radio" name="theme" value={c.value} defaultChecked={current === c.value} />
          <span className={`theme-swatch theme-swatch-${c.value}`} aria-hidden="true" />
          <span>
            <strong>{c.label}</strong>
            <span className="muted small">{c.note}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
