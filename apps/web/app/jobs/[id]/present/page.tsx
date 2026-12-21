import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { can } from "@reroof/auth";
import {
  colorChoices,
  coverPhotoId,
  COLOR_ROLE_LABELS,
  currentMeasurement,
  getJob,
  getPresentationContent,
  getProfile,
  latestQuote,
  pricingSettings,
  type ColorRole,
} from "@reroof/db";
import { readableTextOn } from "@reroof/theme";
import { Slideshow, type SlideshowData } from "@/components/slideshow";
import { UUID } from "@/lib/jobs";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Presentation" };

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> };

/** The homeowner presentation. Only selling prices reach the screen; costs never leave the server. */
export default async function PresentPage({ params, searchParams }: Props) {
  const user = await requireUser();
  if (!can(user.role, "prices.view")) redirect("/");
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const query = await searchParams;

  const data = await inDivision(user, async (tx) => {
    const job = await getJob(tx, id);
    if (job === null) return null;
    if (!can(user.role, "jobs.view_all") && job.salesRepId !== user.userId) return null;
    const quote = await latestQuote(tx, id);
    const measurement = await currentMeasurement(tx, id);
    const content = await getPresentationContent(tx);
    const colors = quote ? await colorChoices(tx, id) : {};
    const settings = await pricingSettings(tx);
    const profile = await getProfile(tx);
    const cover = await coverPhotoId(tx, id);
    const choice = await tx.one<{
      selected_option_key: string | null;
      selections: Record<string, string>;
      contract_signed_on: string | null;
    }>(
      "SELECT selected_option_key, selections, to_char(contract_signed_on, 'YYYY-MM-DD') AS contract_signed_on FROM jobs WHERE id = $1",
      [id],
    );
    return { job, quote, measurement, content, colors, settings, choice, profile, cover };
  });
  if (data === null) notFound();
  const { job, quote, measurement, content, colors, settings, choice, profile, cover } = data;
  if (quote === null || quote.options.length === 0) redirect(`/jobs/${id}?m=need_quote#quote`);
  const branding = await tenantBranding(user.tenantId);

  const problems = (() => {
    try {
      return query.sp ? (JSON.parse(query.sp) as string[]) : [];
    } catch {
      return [];
    }
  })();

  const slideData: SlideshowData = {
    jobId: job.id,
    track: job.track,
    company: {
      name: branding.companyName,
      primaryColor: branding.primaryColor,
      primaryText: readableTextOn(branding.primaryColor),
      logoUrl: branding.logoUrl,
      years: profile.foundedYear ? Math.max(1, new Date().getFullYear() - profile.foundedYear) : null,
      serviceAreas: profile.serviceAreas,
      certifications: profile.certifications,
      licenses: profile.licenses,
      phone: profile.phone.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, "($1) $2-$3"),
    },
    // The job's FieldCam "front of house" photo, when there is one.
    housePhotoUrl: cover ? `/api/photos/${cover}` : null,
    story: { page1: profile.story.page1, page2: profile.story.page2 },
    repName: job.salesRepName,
    customer: {
      name: job.customerName,
      firstName: job.customerName.split(" ")[0] ?? job.customerName,
      address: `${job.street}, ${job.city}, ${job.state} ${job.zip}`,
    },
    measurement: measurement
      ? {
          squares: measurement.squares,
          pitch: measurement.pitch,
          eaveFt: measurement.eaveFt,
          ridgeFt: measurement.ridgeFt,
          valleyFt: measurement.valleyFt,
          penetrations: measurement.penetrations,
        }
      : null,
    options: quote.options.map((o) => ({
      key: o.key,
      label: o.label,
      warranty: o.warranty,
      subtitle: content.optionDetails[o.key]?.subtitle ?? "",
      highlights: content.optionDetails[o.key]?.highlights ?? [],
      priceCents: o.priceCents,
      depositCents: o.depositCents,
      financePriceCents: o.financePriceCents,
      financeDownCents: o.financeDownCents,
      colors: (colors[o.key] ?? []).map((c) => ({
        role: c.role,
        label: COLOR_ROLE_LABELS[c.role as ColorRole],
        quoted: c.quoted,
        choices: c.choices,
      })),
    })),
    recommended: content.recommendedOption,
    selectedKey: choice?.selected_option_key ?? null,
    selections: choice?.selections ?? {},
    signedOn: choice?.contract_signed_on ?? null,
    depositPercent: Math.round(settings.depositRate * 100),
    financeDownPercent: Math.round(settings.financeDownRate * 100),
    content: {
      welcomeTitle: content.welcomeTitle,
      welcomeText: content.welcomeText,
      whyTitle: content.whyTitle,
      whyPoints: content.whyPoints,
      promise: content.promise,
      optionsNote: content.optionsNote,
      financeOffered: content.financeOffered,
      financeLender: content.financeLender,
      financeExampleApr: content.financeExampleApr,
      financeTermsMonths: content.financeTermsMonths,
      financeDisclosure: content.financeDisclosure,
      process: content.process,
      workmanshipYears: content.workmanshipYears,
      workmanshipText: content.workmanshipText,
      manufacturerText: content.manufacturerText,
    },
    saved: query.saved === "1",
    problems,
    locked: !["lead", "needs_measurement", "measured", "presented"].includes(job.stage),
  };

  return <Slideshow data={slideData} />;
}
