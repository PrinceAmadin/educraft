import { LuDownload, LuFile } from "react-icons/lu";
import { fileHref } from "@/lib/files/links";
import { viewerKind } from "@/lib/documents/viewer-kinds";
import { FileRow } from "./FileRow";

const ROW = "flex items-center gap-2 rounded-md p-1.5 text-sm text-foreground transition-colors hover:bg-elevated focus-visible:bg-elevated focus-visible:outline-none";

/** A project file as staff see it: opens in HQ when it can; an outside link opens where it lives. */
export function ProjectFileRow({ file, routeBase }: { file: { id: string; fileName: string; fileUrl: string; storage: string }; routeBase: string }) {
  const href = fileHref(file, routeBase);
  const name = <span className="min-w-0 flex-1 truncate">{file.fileName}</span>;
  if (!href)
    return (
      <p className="flex items-center gap-2 p-1.5 text-sm text-foreground">
        <LuFile className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        {name}
        <span className="text-xs text-danger">Unsafe link hidden</span>
      </p>
    );
  if (file.storage === "PRIVATE_BLOB" || (file.storage === "PUBLIC_BLOB" && viewerKind(file.fileName)))
    return (
      <FileRow href={href} title={file.fileName} fileName={file.fileName} className={ROW}>
        <LuFile className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        {name}
      </FileRow>
    );
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={ROW}>
      <LuFile className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      {name}
      <LuDownload className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </a>
  );
}
