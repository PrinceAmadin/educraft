import { CopyLinkButton } from "@/components/ambassadors/CopyLinkButton";
import { RegistrationList } from "@/components/projects/RegistrationList";
import { getRegistrationService, listRegistrations } from "@/lib/services/registration-view";
import { REGISTRATION_STAFF_TEXT, REGISTRATION_TOPICS_PATH } from "@/lib/registration/rules";
import { formatNaira } from "@/lib/utils";

/**
 * The Registration tab of the project list: every student who paid to register
 * and has no approved topic yet. Not active work and no days counting, so it
 * never appears on the other tabs until someone presses Activate.
 */
export async function RegistrationPanel() {
  const [rows, service] = await Promise.all([listRegistrations(), getRegistrationService()]);
  return (
    <div className="space-y-8">
      {service ? (
        <div id="registration-links" className="scroll-mt-24 rounded-2xl bg-zone p-5">
          <p className="text-sm font-semibold text-foreground">{REGISTRATION_STAFF_TEXT.linksTitle}</p>
          <p className="mt-1 text-sm text-muted-foreground">{REGISTRATION_STAFF_TEXT.linksHint(formatNaira(service.basePrice))}</p>
          <ul className="mt-2 divide-y divide-border/80">
            {[
              { path: REGISTRATION_TOPICS_PATH, title: REGISTRATION_STAFF_TEXT.linkTopicsTitle, hint: REGISTRATION_STAFF_TEXT.linkTopicsHint },
              { path: `/intake/${service.serviceCode}`, title: REGISTRATION_STAFF_TEXT.linkPlainTitle, hint: REGISTRATION_STAFF_TEXT.linkPlainHint },
            ].map((l) => (
              <li key={l.path} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-foreground">{l.title}</p>
                  <p className="text-[13px] text-muted-foreground">{l.hint}</p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <a
                    href={l.path}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-11 items-center px-3 text-sm font-medium text-primary hover:underline"
                  >
                    {REGISTRATION_STAFF_TEXT.openLink}
                  </a>
                  <CopyLinkButton path={l.path} label={REGISTRATION_STAFF_TEXT.copyLink} className="min-h-11" />
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="rounded-2xl bg-gold/10 p-5 text-sm text-foreground">{REGISTRATION_STAFF_TEXT.noService}</p>
      )}
      <RegistrationList rows={rows} />
    </div>
  );
}
