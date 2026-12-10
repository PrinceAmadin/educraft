import type { Metadata } from "next";
import { getPublicForm } from "@/lib/services/questionnaire";
import { PUBLIC_TEXT } from "@/lib/questionnaire/copy";
import { PublicQuestionnaireForm } from "@/components/questionnaire/PublicQuestionnaireForm";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const metadata: Metadata = {
  // Absolute: the site template would add the company name, which respondents never see.
  title: { absolute: "Questionnaire" },
  robots: { index: false, follow: false },
};

/**
 * A student's online questionnaire, answered by their respondents on their
 * phones. No login (the token is the form's address) and no company name
 * anywhere: the respondent sees the student's study and nothing else.
 */
export default async function QuestionnairePage({ params }: { params: { token: string } }) {
  const view = await getPublicForm(params.token);
  return (
    <main className="mx-auto max-w-2xl px-4 py-8 sm:px-6 sm:py-12">
      {view.state === "open" && view.content ? (
        <PublicQuestionnaireForm token={params.token} content={view.content} />
      ) : (
        <div className="rounded-xl bg-zone p-6 text-center">
          <p className="text-base text-foreground">{view.state === "closed" ? PUBLIC_TEXT.closed : PUBLIC_TEXT.notFound}</p>
        </div>
      )}
    </main>
  );
}
