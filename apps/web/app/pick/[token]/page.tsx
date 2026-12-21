import type { Metadata } from "next";
import { dayLabel, viewOffer } from "@reroof/db";
import { readableTextOn } from "@reroof/theme";
import { withOffer } from "@/lib/pick";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Pick your install date", robots: { index: false, follow: false } };

type Props = { params: Promise<{ token: string }>; searchParams: Promise<Record<string, string | undefined>> };

/** The homeowner's page: their three dates, one tap to pick. Light, plain, no login. */
export default async function PickPage({ params, searchParams }: Props) {
  const { token } = await params;
  const query = await searchParams;
  const view = await withOffer(token, (tx) => viewOffer(tx, token));

  if (view === null) {
    return (
      <main className="ho">
        <div className="ho-card">
          <h1>This link doesn&apos;t work</h1>
          <p>Check that you opened the whole link from your message, or contact your roofing company for a new one.</p>
        </div>
      </main>
    );
  }
  const brand = {
    "--ho-brand": view.primaryColor,
    "--ho-brand-text": readableTextOn(view.primaryColor),
  } as React.CSSProperties;

  return (
    <main className="ho" style={brand}>
      <div className="ho-card">
        <p className="ho-company">{view.companyName}</p>
        {view.state === "picked" && view.pickedDay ? (
          <>
            <h1>You&apos;re set for {dayLabel(view.pickedDay)}</h1>
            <p>
              Thanks, {view.customerFirstName}. We&apos;ve put your new roof at {view.address} on the calendar.
              We&apos;ll confirm the crew&apos;s arrival time before install day.
            </p>
          </>
        ) : view.state === "expired" ? (
          <>
            <h1>These dates have expired</h1>
            <p>Contact {view.companyName} and they&apos;ll send you new dates.</p>
          </>
        ) : view.state === "replaced" ? (
          <>
            <h1>These dates were replaced</h1>
            <p>Please use the newest link {view.companyName} sent you.</p>
          </>
        ) : (
          <>
            <h1>Pick your install date</h1>
            <p>
              Hi {view.customerFirstName}, here are the open days for your new roof at {view.address}. Tap the one that
              works best.
            </p>
            {query.e && (
              <p className="ho-error" role="alert">
                {query.e}
              </p>
            )}
            <form method="post" action="/api/pick" className="ho-dates">
              <input type="hidden" name="token" value={token} />
              {view.dates.map((d) => (
                <button key={d.day} type="submit" name="day" value={d.day} disabled={!d.available} className="ho-date">
                  <span>{d.label}</span>
                  {!d.available && <small>Just filled up</small>}
                </button>
              ))}
            </form>
            {view.dates.every((d) => !d.available) && (
              <p>All of these days filled up. Contact {view.companyName} and they&apos;ll send new dates.</p>
            )}
            <p className="ho-small">Weather can move an install day. If it does, we&apos;ll call you first.</p>
          </>
        )}
      </div>
    </main>
  );
}
