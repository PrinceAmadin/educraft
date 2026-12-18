import Link from "next/link";
import { LuPencil } from "react-icons/lu";

/**
 * Edit HQ's own draft (a paper, the ENT report, a deck) before it is handed in (founder, 18 Dec 2026).
 * Saving in the editor files it as the next version of its document, the same as handing it in with changes.
 * Staff screens only. `draft` is "paper-2", "ent" or "deck-1".
 */
export function HqDraftEditLink({ side, projectCode, draft, className }: { side: "admin" | "worker"; projectCode: string; draft: string; className?: string }) {
  return (
    <Link href={`/${side}/projects/${encodeURIComponent(projectCode)}/edit/hq/${draft}`} className={className}>
      <LuPencil className="h-4 w-4" aria-hidden />
      Edit
    </Link>
  );
}
