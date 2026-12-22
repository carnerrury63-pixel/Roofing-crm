"use client";

import { useEffect, useId, useRef, useState } from "react";

export type Suggestion = {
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
  stageLabel: string;
};

/**
 * A text box with a drop-down of matching customers under it as you type. Tapping one either
 * opens that job (search boxes) or hands it to the page (FieldCam, new lead). Typing and pressing
 * Enter without picking still submits the form like a normal search.
 */
export function SuggestBox({
  name,
  placeholder,
  defaultValue = "",
  mode = "open",
  onPick,
  label,
  inputProps = {},
  autoFocus = false,
  showAddress = true,
  valueOnPick,
}: {
  name: string;
  placeholder?: string;
  defaultValue?: string;
  /** "open" goes to the job; "pick" hands the choice to onPick. */
  mode?: "open" | "pick";
  onPick?: (s: Suggestion) => void;
  label?: string;
  inputProps?: React.InputHTMLAttributes<HTMLInputElement>;
  autoFocus?: boolean;
  showAddress?: boolean;
  /** In "pick" mode, what the box should then show (for example the street that was picked). */
  valueOnPick?: (s: Suggestion) => string;
}) {
  const [value, setValue] = useState(defaultValue);
  const [items, setItems] = useState<Suggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [loading, setLoading] = useState(false);
  const listId = useId();
  const seq = useRef(0);
  const skipNext = useRef(false);

  useEffect(() => {
    if (skipNext.current) {
      skipNext.current = false;
      return;
    }
    const term = value.trim();
    if (term.length < 2) {
      setItems([]);
      setOpen(false);
      return;
    }
    const mine = ++seq.current;
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        const res = await fetch(`/api/suggest?q=${encodeURIComponent(term)}`, { credentials: "same-origin" });
        const data = (await res.json()) as { items?: Suggestion[] };
        if (mine !== seq.current) return; // an older answer arriving late
        setItems(data.items ?? []);
        setOpen(true);
        setActive(-1);
      } catch {
        if (mine === seq.current) setItems([]);
      } finally {
        if (mine === seq.current) setLoading(false);
      }
    }, 180);
    return () => clearTimeout(t);
  }, [value]);

  function choose(s: Suggestion) {
    setOpen(false);
    if (mode === "open") {
      window.location.href = `/jobs/${s.jobId}`;
      return;
    }
    skipNext.current = true;
    if (valueOnPick) setValue(valueOnPick(s));
    onPick?.(s);
  }

  const input = (
    <input
      {...inputProps}
      name={name}
      type="search"
      value={value}
      placeholder={placeholder}
      autoComplete="off"
      autoFocus={autoFocus}
      role="combobox"
      aria-expanded={open}
      aria-controls={listId}
      aria-autocomplete="list"
      aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
      onChange={(e) => setValue(e.target.value)}
      onFocus={() => items.length > 0 && setOpen(true)}
      onBlur={() => setTimeout(() => setOpen(false), 150)}
      onKeyDown={(e) => {
        if (!open || items.length === 0) return;
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setActive((a) => (a + 1) % items.length);
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          setActive((a) => (a <= 0 ? items.length - 1 : a - 1));
        } else if (e.key === "Enter" && active >= 0) {
          e.preventDefault();
          choose(items[active] as Suggestion);
        } else if (e.key === "Escape") {
          setOpen(false);
        }
      }}
    />
  );

  return (
    <div className="suggest">
      {label ? (
        <label>
          {label}
          {input}
        </label>
      ) : (
        input
      )}
      {open && (
        <ul className="suggest-list" id={listId} role="listbox">
          {items.length === 0 ? (
            <li className="suggest-empty">
              {loading ? "Looking…" : "No customers match. Keep typing or press Enter."}
            </li>
          ) : (
            items.map((s, i) => (
              <li
                key={s.jobId}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                className={i === active ? "active" : undefined}
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(s);
                }}
              >
                <span className="suggest-name">
                  {s.customerName}
                  {s.jobNumber ? <span className="muted"> · #{s.jobNumber}</span> : null}
                </span>
                {showAddress && (
                  <span className="suggest-sub muted">
                    {s.street}, {s.city} · {s.stageLabel}
                  </span>
                )}
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}
