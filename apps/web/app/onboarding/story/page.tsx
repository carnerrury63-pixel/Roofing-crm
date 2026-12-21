import { redirect } from "next/navigation";
import { can } from "@reroof/auth";
import { getPresentationContent, getProfile, STORY_QUESTIONS } from "@reroof/db";
import { readErrors, SetupFrame } from "@/components/onboarding";
import { inDivision, requireUser, tenantBranding } from "@/lib/server";

export const dynamic = "force-dynamic";
type Props = { searchParams: Promise<Record<string, string | undefined>> };

export default async function StoryStep({ searchParams }: Props) {
  const user = await requireUser();
  if (!can(user.role, "settings.manage")) redirect("/");
  const query = await searchParams;
  const [branding, data] = await Promise.all([
    tenantBranding(user.tenantId),
    inDivision(user, async (tx) => ({ profile: await getProfile(tx), content: await getPresentationContent(tx) })),
  ]);
  const { profile, content } = data;
  const answers = profile.story.answers;
  const why = [...content.whyPoints, ...Array.from({ length: 6 }, () => ({ title: "", body: "" }))].slice(0, 6);

  return (
    <SetupFrame
      user={user}
      branding={branding}
      step="story"
      title="Your story"
      intro="Homeowners buy from people. Answer a few questions in your own words. Short answers are fine. We'll turn them into two pages for your presentation, and you can edit every word."
      notice={
        query.m === "composed"
          ? "Your story is written below. Read it over and change anything that doesn't sound like you."
          : query.m === "saved"
            ? "Saved."
            : null
      }
      errors={readErrors(query.e)}
    >
      <form className="story-form" method="post" action="/api/onboarding/story">
        <section className="panel">
          <h2 className="section-title">A few questions</h2>
          <div className="story-questions">
            {STORY_QUESTIONS.map((q, i) => (
              <label key={q.id}>
                <span>
                  {i + 1}. {q.question}
                </span>
                {q.hint && <span className="hint">{q.hint}</span>}
                <textarea name={`q_${q.id}`} rows={3} maxLength={1500} defaultValue={answers[q.id] ?? ""} />
              </label>
            ))}
          </div>
          <div className="form-actions">
            <button className="btn btn-primary btn-sm" type="submit" name="action" value="compose">
              {profile.story.page1 ? "Rewrite my story from these answers" : "Write my story from these answers"}
            </button>
          </div>
        </section>

        <section className="panel">
          <h2 className="section-title">Your story, as homeowners will see it</h2>
          <p className="muted small">Two pages in your presentation, right after the welcome.</p>
          <label>
            Page 1: who we are
            <textarea name="page1" rows={9} maxLength={4000} defaultValue={profile.story.page1} />
          </label>
          <label>
            Page 2: how we work
            <textarea name="page2" rows={9} maxLength={4000} defaultValue={profile.story.page2} />
          </label>
        </section>

        <section className="panel">
          <h2 className="section-title">Why homeowners choose you</h2>
          <p className="muted small">
            Up to six short points for the &ldquo;Why us&rdquo; page. Leave a row empty to drop it.
          </p>
          <label>
            Page title
            <input name="whyTitle" maxLength={120} defaultValue={content.whyTitle} />
          </label>
          <div className="why-rows">
            {why.map((w, i) => (
              <div key={i} className="why-row">
                <input
                  name={`why_title_${i}`}
                  maxLength={80}
                  defaultValue={w.title}
                  placeholder="Point"
                  aria-label={`Point ${i + 1}`}
                />
                <input
                  name={`why_body_${i}`}
                  maxLength={300}
                  defaultValue={w.body}
                  placeholder="One sentence about it"
                  aria-label={`Point ${i + 1} detail`}
                />
              </div>
            ))}
          </div>
          <label>
            Your promise <span className="hint">closes the page</span>
            <textarea name="promise" rows={2} maxLength={400} defaultValue={content.promise} />
          </label>
          <div className="form-actions">
            <button className="btn btn-primary btn-sm" type="submit" name="action" value="save">
              Save
            </button>
          </div>
        </section>
      </form>
    </SetupFrame>
  );
}
