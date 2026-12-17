import Link from "next/link";
import { LuPencil } from "react-icons/lu";
import { isEditable } from "@/lib/documents/viewer-kinds";
import { cn } from "@/lib/utils";

/** Opens a chapter or document in HQ's editor. Staff screens only: no client screen offers it. */
export function EditLink({ href, title, fileName, className }: { href: string; title: string; fileName: string; className?: string }) {
  if (!isEditable(fileName)) return null;
  return (
    <Link
      href={href}
      aria-label={`Edit ${title}`}
      title="Edit in HQ"
      className={cn("inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-elevated hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", className)}
    >
      <LuPencil className="size-4" aria-hidden />
    </Link>
  );
}
