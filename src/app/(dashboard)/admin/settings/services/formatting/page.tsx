import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { LuArrowLeft } from "react-icons/lu";
import { auth } from "@/lib/auth";
import { SettingsTabs } from "@/components/settings/SettingsTabs";
import { FormattingRulesForm, type RuleGroup } from "@/components/settings/FormattingRulesForm";
import { ARM_RULE_LIST } from "@/lib/formatting/engine/checks";
import { ALWAYS_REQUIRED, NEEDS_THE_STUDENT, RULE_GROUPS, SWITCHABLE_RULES } from "@/lib/formatting/required-rules";
import { currentRequired } from "@/lib/formatting/run";

export const metadata: Metadata = { title: "Formatting rules" };
export const dynamic = "force-dynamic";

/** Which formatting rules a Formatting order must pass (12 Dec 2026). The founder's alone: rbac.ts limits the route. */
export default async function FormattingRulesPage() {
  const session = await auth();
  if (session?.user?.role !== "SUPER_ADMIN") redirect("/admin/settings");
  const required = await currentRequired("FORMAT_ONLY");
  const option = (r: { id: string; title: string }) => ({ id: r.id, title: r.title });
  const groups: RuleGroup[] = RULE_GROUPS.map(([title, re]) => ({ title, rules: SWITCHABLE_RULES.filter((r) => re.test(r.id)).map(option) }));

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">Settings</h1>
        <p className="mt-1 text-sm text-muted-foreground">Company details, service catalogue, team access and bank details.</p>
      </div>

      <SettingsTabs active="services" role={session.user.role} />

      <div>
        <Link href="/admin/settings/services" className="inline-flex min-h-11 items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
          <LuArrowLeft className="size-4" aria-hidden />
          Services
        </Link>
        <h2 className="mt-1 text-lg font-semibold text-foreground">Formatting rules</h2>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          What a Formatting order must pass before it goes back to the client. HQ measures every finished file against these, and an upload that misses one is
          not taken. A change applies to the next file checked or released.
        </p>
      </div>

      <FormattingRulesForm
        groups={groups}
        always={ARM_RULE_LIST.filter((r) => ALWAYS_REQUIRED.has(r.id)).map(option)}
        told={ARM_RULE_LIST.filter((r) => NEEDS_THE_STUDENT.has(r.id)).map(option)}
        initial={SWITCHABLE_RULES.map((r) => r.id).filter((id) => required.has(id))}
      />
    </div>
  );
}
