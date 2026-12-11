import type { Metadata } from "next";
import { getPreviewForm } from "@/lib/services/questionnaire";
import { PUBLIC_TEXT } from "@/lib/questionnaire/copy";
import { PublicQuestionnaireForm } from "@/components/questionnaire/PublicQuestionnaireForm";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const metadata: Metadata = {
  title: { absolute: "Questionnaire preview" },
  robots: { index: false, follow: false },
};

/**
 * The online questionnaire exactly as respondents will see it, for staff, the
 * student and their supervisor to try before it opens. Nothing answered here
 * is sent or saved. No login and no company name, like the live form.
 */
export default async function QuestionnairePreviewPage({ params }: { params: { token: string } }) {
  const view = await getPreviewForm(params.token);
  return (
    <main className="mx-auto max-w-2xl px-4 py-8 sm:px-6 sm:py-12">
      {view.state === "open" && view.content ? (
        <PublicQuestionnaireForm token={params.token} content={view.content} preview />
      ) : (
        <div className="rounded-xl bg-zone p-6 text-center">
          <p className="text-base text-foreground">{view.state === "closed" ? PUBLIC_TEXT.previewPrinted : PUBLIC_TEXT.notFound}</p>
        </div>
      )}
    </main>
  );
}
