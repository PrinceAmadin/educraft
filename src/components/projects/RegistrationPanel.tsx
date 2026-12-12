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
        <div className="flex flex-col gap-3 rounded-2xl bg-zone p-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="text-sm font-medium text-foreground">{REGISTRATION_STAFF_TEXT.linkTitle}</p>
            <p className="mt-1 text-sm text-muted-foreground">{REGISTRATION_STAFF_TEXT.linkHint(formatNaira(service.basePrice))}</p>
          </div>
          <CopyLinkButton path={REGISTRATION_TOPICS_PATH} label={REGISTRATION_STAFF_TEXT.copyLink} className="min-h-11 shrink-0" />
        </div>
      ) : (
        <p className="rounded-2xl bg-gold/10 p-5 text-sm text-foreground">{REGISTRATION_STAFF_TEXT.noService}</p>
      )}
      <RegistrationList rows={rows} />
    </div>
  );
}
