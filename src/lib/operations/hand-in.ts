/** What people read when finished work is handed in. Pure. */

import { namesInWords } from "@/lib/pipeline";

/** Where HQ's draft of one document stands: free to send, already sent, sent back, with the client, or not now. */
export interface HandInState {
  state: "OPEN" | "WAITING" | "RETURNED" | "RELEASED" | "CLOSED";
  /** CLOSED: why. RETURNED: the reviewer's note. */
  reason: string | null;
}

/** A check that stops HQ's draft going on as it is: one that failed, or a blank somebody still has to fill. */
export function stopsSending(item: { id: string; status: string }): boolean {
  return item.status === "FAIL" || (item.id === "BLANKS" && item.status !== "PASS");
}

export const SEND_DRAFT_TEXT = {
  /** What to do with a finished draft, and where it goes. */
  heading: "What to do with this draft",
  body: (against: string) => `Download it and read it against ${against}. If it is right, send it from here. If anything needs changing, correct it in Word and upload your version.`,
  tick: (against: string) => `I have read it against ${against}, and nothing needs changing.`,
  send: (toQa: boolean) => (toQa ? "Send to QA" : "Send for review"),
  upload: "Upload my corrected version",
  failed: "This draft is not ready to go as it is. Download it, put right what the checks below point out, and upload your version.",
  sent: (toQa: boolean, missing: readonly string[]) =>
    toQa ? "Sent to QA. You will be told when it is approved or sent back." : missing.length ? `Sent. The work goes to QA once ${namesInWords(missing)} ${missing.length === 1 ? "is" : "are"} in too.` : "Sent for review. You will be told the result.",
  waiting: "This has been sent and is waiting for review. Nothing to do here until the result comes.",
  released: "The client has this document.",
  returned: "It was sent back. Correct it in Word and upload your version.",
} as const;

export const HAND_IN_TEXT = {
  officeSentTitle: "Sent to QA",
  officeSent: (code: string, title: string) => `${code}: the office uploaded ${title} and sent the work to QA. There is nothing for you to do now.`,
  alreadyWaiting: (title: string) => `A version of ${title} is already waiting for review. To replace it, upload a new one on the Documents tab.`,
  notRead: "Read the draft against the client's material first, then tick the box that says so.",
  checksFailed: (title: string, failed: readonly string[]) =>
    `${title} cannot go as it is: ${failed.length === 1 ? "one check" : `${failed.length} checks`} did not pass (${failed.slice(0, 3).join("; ")}${failed.length > 3 ? "; and more" : ""}). Download it, correct it, and upload your version.`,
  notWritten: "The draft is not finished yet.",
  hqNote: "HQ's draft, read and sent as it is.",
  /** The admin's answer after uploading finished work that QA has not approved yet. */
  adminUploaded: (a: { title: string; movedToQa: boolean; missing: readonly string[]; status: string }): string => {
    if (a.movedToQa) return `${a.title} is saved and the project is now in the QA queue. Approve it there and it can go to the client.`;
    if (a.missing.length) return `${a.title} is saved. The project goes to QA once ${namesInWords(a.missing)} ${a.missing.length === 1 ? "is" : "are"} uploaded too.`;
    if (a.status === "SUBMITTED" || a.status === "IN_QA_REVIEW") return `${a.title} is saved and replaces the version QA is looking at. Approve it in QA and it can go to the client.`;
    if (a.status === "AWAITING_CLIENT_INPUT") return `${a.title} is saved. The project is waiting for the client: resume the work, then send it to QA.`;
    return `${a.title} is saved. It goes to QA once a specialist has the project and has started it.`;
  },
} as const;
