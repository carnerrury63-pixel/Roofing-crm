"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export type SlideOption = {
  key: string;
  label: string;
  warranty: string;
  subtitle: string;
  highlights: string[];
  priceCents: number;
  depositCents: number;
  financePriceCents: number;
  financeDownCents: number;
  colors: { role: string; label: string; quoted: string; choices: { itemNumber: string; description: string }[] }[];
};

export type SlideshowData = {
  jobId: string;
  track: "retail" | "insurance";
  company: {
    name: string;
    primaryColor: string;
    primaryText: string;
    logoUrl: string | null;
    years: number | null;
    serviceAreas: string;
    certifications: string;
    licenses: string;
    phone: string;
  };
  /** The front-of-house photo from FieldCam, once photos exist. */
  housePhotoUrl: string | null;
  story: { page1: string; page2: string };
  repName: string | null;
  customer: { name: string; firstName: string; address: string };
  measurement: {
    squares: number;
    pitch: string;
    eaveFt: number;
    ridgeFt: number;
    valleyFt: number;
    penetrations: number;
  } | null;
  options: SlideOption[];
  recommended: string;
  selectedKey: string | null;
  selections: Record<string, string>;
  signedOn: string | null;
  depositPercent: number;
  financeDownPercent: number;
  content: {
    welcomeTitle: string;
    welcomeText: string;
    whyTitle: string;
    whyPoints: { title: string; body: string }[];
    promise: string;
    optionsNote: string;
    financeOffered: boolean;
    financeLender: string;
    financeExampleApr: number;
    financeTermsMonths: number[];
    financeDisclosure: string;
    process: { title: string; body: string }[];
    workmanshipYears: number;
    workmanshipText: string;
    manufacturerText: string;
  };
  saved: boolean;
  problems: string[];
  /** Sold already: show the plan, no changes. */
  locked: boolean;
};

const usd = (cents: number) =>
  (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

function monthly(principalCents: number, apr: number, months: number): number {
  if (principalCents <= 0 || months <= 0) return 0;
  const raw =
    apr <= 0 ? principalCents / months : (principalCents * (apr / 12)) / (1 - Math.pow(1 + apr / 12, -months));
  return Math.ceil(raw / 100) * 100;
}

const ROOF_PARTS = [
  [
    "Decking",
    "The wood your whole roof is fastened to. Once the old roof is off we check it and replace soft or rotted sections.",
  ],
  ["Underlayment", "A water-resistant layer over the decking: the backup that keeps wind-driven rain off the wood."],
  [
    "Ice and water shield",
    "A self-sealing membrane where water collects most, like valleys and around pipes. It seals around nails.",
  ],
  ["Flashing", "Metal where the roof meets a wall or chimney, turning water away from the joint."],
  [
    "Ventilation",
    "Air comes in low at the soffits and leaves at the ridge. An attic that breathes helps the roof last.",
  ],
  ["Shingles", "The surface you see. They shed water and stand up to sun, wind and hail."],
] as const;

type SlideId =
  | "welcome"
  | "story1"
  | "story2"
  | "why"
  | "found"
  | "roof"
  | "options"
  | "price"
  | "finance"
  | "insurance"
  | "process"
  | "guarantee"
  | "plan";

export function Slideshow({ data }: { data: SlideshowData }) {
  const slides: SlideId[] = useMemo(() => {
    const story: SlideId[] = [
      ...(data.story.page1 ? (["story1"] as const) : []),
      ...(data.story.page2 ? (["story2"] as const) : []),
    ];
    const money: SlideId[] =
      data.track === "insurance"
        ? ["insurance", "options"]
        : data.content.financeOffered
          ? ["options", "price", "finance"]
          : ["options", "price"];
    return ["welcome", ...story, "why", "found", "roof", ...money, "process", "guarantee", "plan"];
  }, [data.track, data.story.page1, data.story.page2, data.content.financeOffered]);
  const [index, setIndex] = useState(data.saved || data.problems.length > 0 ? slides.length - 1 : 0);
  const [choice, setChoice] = useState(
    data.selectedKey ??
      (data.options.some((o) => o.key === data.recommended) ? data.recommended : data.options[0]?.key) ??
      "",
  );
  const [mode, setMode] = useState<"cash" | "finance">("cash");
  const [term, setTerm] = useState(
    data.content.financeTermsMonths[Math.min(1, data.content.financeTermsMonths.length - 1)] ?? 120,
  );
  const chosen = data.options.find((o) => o.key === choice) ?? data.options[0];
  const go = useCallback(
    (n: number) => setIndex((i) => Math.max(0, Math.min(slides.length - 1, i + n))),
    [slides.length],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && ["INPUT", "SELECT", "TEXTAREA"].includes(t.tagName)) return;
      if (e.key === "ArrowRight" || e.key === "PageDown" || e.key === " ") go(1);
      if (e.key === "ArrowLeft" || e.key === "PageUp") go(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go]);

  // Swipe left and right on a tablet or phone.
  const start = useRef<{ x: number; y: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType !== "mouse") start.current = { x: e.clientX, y: e.clientY };
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const s = start.current;
    start.current = null;
    if (!s) return;
    const dx = e.clientX - s.x;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(e.clientY - s.y) * 1.5) go(dx < 0 ? 1 : -1);
  };

  const slide = slides[index];
  const brand = {
    "--p-brand": data.company.primaryColor,
    "--p-brand-text": data.company.primaryText,
  } as React.CSSProperties;
  const c = data.content;

  return (
    <div className="pres" style={brand} onPointerDown={onPointerDown} onPointerUp={onPointerUp}>
      <header className="pres-top">
        <span className="pres-company">
          {data.company.logoUrl ? (
            <img src={data.company.logoUrl} alt={data.company.name} className="pres-logo" />
          ) : (
            data.company.name
          )}
        </span>
        <span className="pres-count">
          {index + 1} / {slides.length}
        </span>
        <a className="pres-exit" href={`/jobs/${data.jobId}`}>
          Close
        </a>
      </header>

      <main className="pres-body" key={slide}>
        {slide === "welcome" && (
          <section className={`pres-slide${data.housePhotoUrl ? " pres-welcome-photo" : ""}`}>
            {data.housePhotoUrl && <img className="pres-house" src={data.housePhotoUrl} alt="Your home" />}
            <p className="pres-kicker">Prepared for {data.customer.name}</p>
            <h1>{c.welcomeTitle}</h1>
            <p className="pres-lead">{c.welcomeText}</p>
            <dl className="pres-facts">
              <div>
                <dt>Property</dt>
                <dd>{data.customer.address}</dd>
              </div>
              {data.repName && (
                <div>
                  <dt>Your roofing pro</dt>
                  <dd>{data.repName}</dd>
                </div>
              )}
            </dl>
          </section>
        )}

        {(slide === "story1" || slide === "story2") && (
          <section className="pres-slide pres-story">
            <p className="pres-kicker">Our story{slide === "story2" ? " · continued" : ""}</p>
            <h1>{slide === "story1" ? `About ${data.company.name}` : "How we work"}</h1>
            {(slide === "story1" ? data.story.page1 : data.story.page2).split(/\n{2,}/).map((para, i) => (
              <p key={i}>{para}</p>
            ))}
          </section>
        )}

        {slide === "why" && (
          <section className="pres-slide">
            <h1>{c.whyTitle}</h1>
            <div className="pres-grid">
              {c.whyPoints.map((p) => (
                <article key={p.title} className="pres-card">
                  <h3>{p.title}</h3>
                  <p>{p.body}</p>
                </article>
              ))}
            </div>
            {(data.company.years || data.company.certifications || data.company.serviceAreas) && (
              <div className="pres-badges">
                {data.company.years ? <span>{data.company.years}+ years in business</span> : null}
                {data.company.serviceAreas ? <span>Serving {data.company.serviceAreas}</span> : null}
                {data.company.certifications ? <span>{data.company.certifications}</span> : null}
              </div>
            )}
            <p className="pres-promise">{c.promise}</p>
          </section>
        )}

        {slide === "found" && (
          <section className="pres-slide">
            <p className="pres-kicker">What we found</p>
            <h1>Your roof, measured</h1>
            {data.measurement ? (
              <div className="pres-stats">
                <div>
                  <strong>{data.measurement.squares}</strong>
                  <span>squares (100 sq ft each)</span>
                </div>
                <div>
                  <strong>{data.measurement.pitch}</strong>
                  <span>main pitch</span>
                </div>
                <div>
                  <strong>{Math.round(data.measurement.eaveFt)} ft</strong>
                  <span>of eaves</span>
                </div>
                <div>
                  <strong>{Math.round(data.measurement.ridgeFt)} ft</strong>
                  <span>of ridge</span>
                </div>
                <div>
                  <strong>{Math.round(data.measurement.valleyFt)} ft</strong>
                  <span>of valleys</span>
                </div>
                <div>
                  <strong>{data.measurement.penetrations}</strong>
                  <span>pipes and vents</span>
                </div>
              </div>
            ) : (
              <p className="pres-lead">The roof hasn&apos;t been measured yet.</p>
            )}
            <p className="pres-note">Inspection photos show here once photos are added to the job.</p>
          </section>
        )}

        {slide === "roof" && (
          <section className="pres-slide">
            <p className="pres-kicker">How a roof system works</p>
            <h1>Six parts working together</h1>
            <ol className="pres-parts">
              {ROOF_PARTS.map(([title, body]) => (
                <li key={title}>
                  <h3>{title}</h3>
                  <p>{body}</p>
                </li>
              ))}
            </ol>
          </section>
        )}

        {slide === "insurance" && (
          <section className="pres-slide">
            <p className="pres-kicker">Insurance claims</p>
            <h1>What your insurer pays, and when</h1>
            <ol className="pres-parts">
              <li>
                <h3>Your deductible</h3>
                <p>
                  The part you pay under your policy. It&apos;s never waived; it&apos;s collected or scheduled like any
                  payment.
                </p>
              </li>
              <li>
                <h3>The first check</h3>
                <p>The actual cash value (ACV) of the roof, minus your deductible.</p>
              </li>
              <li>
                <h3>Depreciation</h3>
                <p>Held back until the work is finished. We send completion proof so it&apos;s released.</p>
              </li>
              <li>
                <h3>Supplements</h3>
                <p>If the adjuster missed items the roof needs, we document them and ask the insurer to add them.</p>
              </li>
            </ol>
            <p className="pres-note">
              We don&apos;t negotiate your claim; we document the roof so your insurer has what it needs.
            </p>
          </section>
        )}

        {slide === "options" && (
          <section className="pres-slide">
            <p className="pres-kicker">Your options</p>
            <h1>Tap the one you like</h1>
            <div className="pres-options">
              {data.options.map((o, i) => (
                <button
                  key={o.key}
                  type="button"
                  className={`pres-option${choice === o.key ? " chosen" : ""}`}
                  onClick={() => setChoice(o.key)}
                  aria-pressed={choice === o.key}
                >
                  <span className="pres-option-top">
                    <span>Option {i + 1}</span>
                    {o.key === data.recommended && <span className="pres-badge">Recommended</span>}
                  </span>
                  <strong>{o.label}</strong>
                  {o.subtitle && <span className="pres-sub">{o.subtitle}</span>}
                  {o.highlights.length > 0 && (
                    <ul>
                      {o.highlights.map((h) => (
                        <li key={h}>{h}</li>
                      ))}
                    </ul>
                  )}
                  <span className="pres-warranty">{o.warranty}</span>
                  {data.track === "insurance" && <span className="pres-price-sm">{usd(o.priceCents)}</span>}
                </button>
              ))}
            </div>
            <p className="pres-note">{c.optionsNote}</p>
          </section>
        )}

        {slide === "price" && (
          <section className="pres-slide">
            <p className="pres-kicker">Your price</p>
            <h1>Priced for your roof</h1>
            {c.financeOffered && (
              <div className="pres-toggle" role="group" aria-label="How you'd pay">
                <button type="button" aria-pressed={mode === "cash"} onClick={() => setMode("cash")}>
                  Cash · {data.depositPercent}% deposit
                </button>
                <button type="button" aria-pressed={mode === "finance"} onClick={() => setMode("finance")}>
                  Finance · {data.financeDownPercent}% down
                </button>
              </div>
            )}
            <div className="pres-options">
              {data.options.map((o) => (
                <button
                  key={o.key}
                  type="button"
                  className={`pres-option pres-price${choice === o.key ? " chosen" : ""}`}
                  onClick={() => setChoice(o.key)}
                  aria-pressed={choice === o.key}
                >
                  <span className="pres-option-top">
                    <span>{o.label}</span>
                    {o.key === data.recommended && <span className="pres-badge">Recommended</span>}
                  </span>
                  <strong className="pres-big">{usd(mode === "cash" ? o.priceCents : o.financePriceCents)}</strong>
                  <span className="pres-sub">
                    {mode === "cash"
                      ? `${usd(o.depositCents)} deposit to schedule`
                      : `${usd(o.financeDownCents)} down, about ${usd(
                          monthly(o.financePriceCents - o.financeDownCents, c.financeExampleApr, term),
                        )}/mo*`}
                  </span>
                </button>
              ))}
            </div>
            <p className="pres-note">
              Every roof is different. Your price is built from what your home needs.
              {mode === "finance" ? " *Estimate only; see the next page." : ""}
            </p>
          </section>
        )}

        {slide === "finance" && chosen && (
          <section className="pres-slide">
            <p className="pres-kicker">Financing</p>
            <h1>Prefer a monthly payment?</h1>
            <p className="pres-lead">Through {c.financeLender}.</p>
            <div className="pres-toggle" role="group" aria-label="Term">
              {c.financeTermsMonths.map((t) => (
                <button key={t} type="button" aria-pressed={term === t} onClick={() => setTerm(t)}>
                  {t} months
                </button>
              ))}
            </div>
            <div className="pres-options">
              {data.options.map((o) => (
                <div key={o.key} className={`pres-option pres-price${choice === o.key ? " chosen" : ""}`}>
                  <span className="pres-option-top">
                    <span>{o.label}</span>
                  </span>
                  <strong className="pres-big">
                    {usd(monthly(o.financePriceCents - o.financeDownCents, c.financeExampleApr, term))}
                    <small>/mo*</small>
                  </strong>
                  <span className="pres-sub">
                    {usd(o.financeDownCents)} down on {usd(o.financePriceCents)}
                  </span>
                </div>
              ))}
            </div>
            <p className="pres-note">
              *Example rate {(c.financeExampleApr * 100).toFixed(2)}% APR. {c.financeDisclosure}
            </p>
          </section>
        )}

        {slide === "process" && (
          <section className="pres-slide">
            <p className="pres-kicker">Our process</p>
            <h1>What happens after you say yes</h1>
            <ol className="pres-steps">
              {c.process.map((p) => (
                <li key={p.title}>
                  <h3>{p.title}</h3>
                  <p>{p.body}</p>
                </li>
              ))}
            </ol>
          </section>
        )}

        {slide === "guarantee" && (
          <section className="pres-slide">
            <p className="pres-kicker">Guarantees</p>
            <h1>Two layers of protection</h1>
            <p className="pres-lead">{c.manufacturerText}</p>
            <div className="pres-grid two">
              <article className="pres-card">
                <h3>
                  {c.workmanshipYears}-year workmanship warranty from {data.company.name}
                </h3>
                <p>{c.workmanshipText}</p>
                {data.company.phone && <p className="pres-small">Call us: {data.company.phone}</p>}
                {data.company.licenses && <p className="pres-small">{data.company.licenses}</p>}
              </article>
              <article className="pres-card">
                <h3>Manufacturer warranty</h3>
                <ul>
                  {data.options.map((o) => (
                    <li key={o.key}>
                      <strong>{o.label}:</strong> {o.warranty}
                    </li>
                  ))}
                </ul>
              </article>
            </div>
          </section>
        )}

        {slide === "plan" && chosen && (
          <section className="pres-slide">
            <p className="pres-kicker">Your plan</p>
            <h1>{chosen.label}</h1>
            {data.saved && <p className="pres-ok">Saved. Your choice is on file.</p>}
            {data.problems.length > 0 && (
              <div className="pres-error" role="alert">
                {data.problems.map((p) => (
                  <p key={p}>{p}</p>
                ))}
              </div>
            )}
            <div className="pres-plan">
              <div>
                <span>{data.track === "insurance" ? "Roof price" : "Cash price"}</span>
                <strong>{usd(chosen.priceCents)}</strong>
              </div>
              {data.track === "retail" && (
                <div>
                  <span>Deposit to schedule</span>
                  <strong>{usd(chosen.depositCents)}</strong>
                </div>
              )}
              {data.track === "insurance" && (
                <div>
                  <span>Paid through your claim</span>
                  <strong>Your deductible</strong>
                </div>
              )}
            </div>
            {data.locked ? (
              <p className="pres-ok">This job is sold. The option and colors are on the order.</p>
            ) : (
              <form className="pres-form" method="post" action={`/api/jobs/${data.jobId}/selection`}>
                <input type="hidden" name="option" value={chosen.key} />
                <input type="hidden" name="signed" value={data.signedOn ?? ""} />
                <input type="hidden" name="back" value={`/jobs/${data.jobId}/present`} />
                {chosen.colors.map((col) => (
                  <label key={col.role}>
                    {col.label}
                    <select
                      name={`color_${chosen.key}_${col.role}`}
                      defaultValue={data.selectedKey === chosen.key ? (data.selections[col.role] ?? "") : ""}
                    >
                      <option value="">
                        {col.role === "field"
                          ? "Pick a color…"
                          : col.role === "hipRidge"
                            ? "Match the shingle"
                            : "Standard color"}
                      </option>
                      {col.choices.map((x) => (
                        <option key={x.itemNumber} value={x.itemNumber}>
                          {x.description}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
                <button className="pres-cta" type="submit">
                  Save {data.customer.firstName}&apos;s choice
                </button>
              </form>
            )}
            <p className="pres-note">
              Saving records the option and colors on the job. The agreement is signed separately.
            </p>
          </section>
        )}
      </main>

      <nav className="pres-nav" aria-label="Slides">
        <button type="button" onClick={() => go(-1)} disabled={index === 0} aria-label="Previous slide">
          ←
        </button>
        <div className="pres-dots">
          {slides.map((s, i) => (
            <button
              key={s}
              type="button"
              aria-label={`Slide ${i + 1}`}
              aria-current={i === index ? "step" : undefined}
              onClick={() => setIndex(i)}
            />
          ))}
        </div>
        <button type="button" onClick={() => go(1)} disabled={index === slides.length - 1} aria-label="Next slide">
          →
        </button>
      </nav>
    </div>
  );
}
