import { ProjectFileRow } from "@/components/documents/viewer/ProjectFileRow";
import { formatDate } from "@/lib/utils";
import type { ProjectDetail } from "@/lib/services/projects";

type ProjectFile = ProjectDetail["files"][number];

function humanSize(bytes: number | null): string | null {
  if (!bytes || bytes <= 0) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** `routeBase`: the admin project API path, e.g. /api/admin/projects/EC-00008 (private files download through it). */
export function FileList({ files, routeBase }: { files: ProjectFile[]; routeBase: string }) {
  return (
    <ul className="divide-y divide-border/80">
      {files.map((file) => {
        const size = humanSize(file.fileSize);
        return (
          <li key={file.id} className="py-1.5">
            <ProjectFileRow file={file} routeBase={routeBase} />
            <p className="pl-8 text-xs text-muted-foreground">
              {formatDate(file.createdAt)}
              {size ? ` · ${size}` : ""}
            </p>
          </li>
        );
      })}
    </ul>
  );
}
