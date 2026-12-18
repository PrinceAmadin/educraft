import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import type { ClientScope } from "@/lib/api";
import { codeFirstName, deliverableGate, downloadName, extensionOf, type LockReason } from "@/lib/files/policy";
import { isApprovedFile } from "@/lib/documents/download-formats";

/**
 * Who may download which project file. The download routes ask here first and
 * answer 404 for anything the caller must not know exists.
 *
 *  - Admins: any file on the project.
 *  - The assigned worker: the brief's files and chapter uploads, never message
 *    attachments (client <-> EduCraft only) or files an admin hid. A replaced
 *    worker loses access at once, since the project is matched on workerId.
 *  - The client: released chapters/documents whose payment rule is met, and
 *    attachments in their own message thread.
 */

export interface DownloadableFile {
  id: string;
  fileName: string;
  fileUrl: string;
  fileType: string | null;
  fileSize: number | null;
  storage: "EXTERNAL_LINK" | "PUBLIC_BLOB" | "PRIVATE_BLOB";
  blobPathname: string | null;
  /** The project's database id (for the PDF copy). */
  projectId?: string;
  /** Approved = the file the client receives of a released version: the only files offered as PDF (download-formats.ts). */
  approved?: boolean;
}

const fileSelect = {
  id: true,
  fileName: true,
  fileUrl: true,
  fileType: true,
  fileSize: true,
  storage: true,
  blobPathname: true,
  projectId: true,
} satisfies Prisma.ProjectFileSelect;

/** What decides whether a file is approved (isApprovedFile). */
const approvalSelect = {
  version: { select: { releaseNo: true, formattedFileId: true } },
  formattedFor: { select: { releaseNo: true } },
} satisfies Prisma.ProjectFileSelect;

/** The files a worker may see on their assigned project. */
export const WORKER_FILE_WHERE = {
  deletedAt: null,
  hiddenFromWorkerAt: null,
  messageId: null,
  NOT: { category: "message_attachment" },
} satisfies Prisma.ProjectFileWhereInput;

const projectMatch = (idOrCode: string) => ({ OR: [{ id: idOrCode }, { projectId: idOrCode }] });

const staffSelect = { ...fileSelect, ...approvalSelect, project: { select: { projectId: true, projectTitle: true } } } satisfies Prisma.ProjectFileSelect;

/** Staff downloads lead with the project code (codeFirstName), so chapter files sort and read by number. */
function forStaff(row: Prisma.ProjectFileGetPayload<{ select: typeof staffSelect }> | null): DownloadableFile | null {
  if (!row) return null;
  const { project, version, formattedFor, ...file } = row;
  return {
    ...file,
    fileName: codeFirstName(file.fileName, project.projectTitle, project.projectId),
    approved: isApprovedFile({ asVersion: version, asFormattedCopy: formattedFor }),
  };
}

export async function fileForAdmin(projectIdOrCode: string, fileId: string): Promise<DownloadableFile | null> {
  return forStaff(
    await db.projectFile.findFirst({
      where: { id: fileId, deletedAt: null, project: projectMatch(projectIdOrCode) },
      select: staffSelect,
    }),
  );
}

export async function fileForWorker(workerId: string, projectIdOrCode: string, fileId: string): Promise<DownloadableFile | null> {
  return forStaff(
    await db.projectFile.findFirst({
      where: { id: fileId, ...WORKER_FILE_WHERE, project: { workerId, ...projectMatch(projectIdOrCode) } },
      select: staffSelect,
    }),
  );
}

export type ClientFileResult =
  | { kind: "ok"; file: DownloadableFile; downloadAs: string }
  | { kind: "locked"; reason: LockReason }
  | { kind: "missing" };

function readCode(code: string): string {
  try {
    return decodeURIComponent(code).trim().toUpperCase();
  } catch {
    return code.trim().toUpperCase();
  }
}

export async function fileForClient(scope: ClientScope, code: string, fileId: string): Promise<ClientFileResult> {
  const file = await db.projectFile.findFirst({
    where: {
      id: fileId,
      deletedAt: null,
      storage: "PRIVATE_BLOB",
      project: { projectId: readCode(code), clientId: { in: scope.clientIds } },
    },
    select: {
      ...fileSelect,
      messageId: true,
      chatMessage: { select: { conversation: { select: { kind: true } } } },
      project: { select: { projectId: true, status: true, downpaymentStatus: true, balanceStatus: true, deliveredOnTrustAt: true } },
      version: {
        select: {
          releaseNo: true,
          formattedFileId: true,
          deliverable: { select: { title: true, access: true, archivedAt: true, clientHidden: true } },
        },
      },
      // Chapter gate: the formatted copy of a reviewed chapter, under the same rules as the version it copies.
      formattedFor: {
        select: {
          releaseNo: true,
          formattedFileId: true,
          deliverable: { select: { title: true, access: true, archivedAt: true, clientHidden: true } },
        },
      },
    },
  });
  if (!file) return { kind: "missing" };

  // An attachment in the client's own chat (either side's). Never one from the Team chat.
  if (file.messageId || file.chatMessage?.conversation.kind === "PROJECT_CLIENT") {
    return { kind: "ok", file: { ...file, approved: false }, downloadAs: file.fileName };
  }

  // A released chapter or document (never an item kept off the client's list, such as a one-chapter order's chapter).
  const v = file.version ?? file.formattedFor;
  if (!v || v.releaseNo == null || v.deliverable.archivedAt || v.deliverable.clientHidden) return { kind: "missing" };
  // Once a formatted copy exists, the client gets that and never the specialist's own file.
  if (file.version && file.version.formattedFileId) return { kind: "missing" };
  const gate = deliverableGate(true, v.deliverable.access, file.project);
  if (gate.state === "locked") return { kind: "locked", reason: gate.reason };
  if (gate.state !== "open") return { kind: "missing" };
  const label = v.releaseNo > 1 ? `${v.deliverable.title} (version ${v.releaseNo})` : v.deliverable.title;
  return {
    kind: "ok",
    // Reaching here means a released version's client-facing file: approved.
    file: { ...file, approved: isApprovedFile({ asVersion: file.version, asFormattedCopy: file.formattedFor }) },
    downloadAs: downloadName([file.project.projectId, label], extensionOf(file.fileName)),
  };
}
