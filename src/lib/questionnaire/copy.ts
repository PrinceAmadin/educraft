/**
 * Every sentence the questionnaire feature shows, by audience, in plain words.
 * Clients never see the word "AI" or who drafted it (Rule 4).
 */

export type QuestionnaireFormatName = "PRINTED" | "ONLINE" | "CLIENT_SUPPLIED";

export const FORMAT_TEXT: Record<QuestionnaireFormatName, { label: string; hint: string }> = {
  PRINTED: {
    label: "Printed questionnaire",
    hint: "A Word file the student prints and hands to respondents: a consent letter, then the questions.",
  },
  ONLINE: {
    label: "Online form",
    hint: "A link the student shares with respondents. Answers land in HQ and become the data sheet when the form closes.",
  },
  CLIENT_SUPPLIED: {
    label: "Client's own questionnaire",
    hint: "The student already has an approved questionnaire. Nothing is written here; their data comes through the data request as before.",
  },
};

export const STAFF_TEXT = {
  title: "Questionnaire",
  intro: "Write the study's questionnaire here. Once you or the COO approve it, it goes to the client for their supervisor to approve or correct.",
  needsObjectives: "Approve the mode card (aim and objectives) first: the questionnaire is written from the objectives.",
  notMode2: "Questionnaires are written for survey studies (Mode 2).",
  pickFormat: "How will respondents answer?",
  start: "Write questionnaire",
  drafting: "Writing the questionnaire. This takes about a minute.",
  save: "Save changes",
  submit: "Submit for approval",
  approveSend: "Approve and send to client",
  returnIt: "Send back with a note",
  revise: "Rewrite from the corrections",
  download: "Download Word file",
  open: "Open the form",
  close: "Close the form",
  recordApproval: "Supervisor approved (record it)",
  recordChanges: "Supervisor asked for changes (record it)",
  holdsChapter3: "Chapter 3 waits until the supervisor approves the questionnaire.",
  holdsChapter3Online: "Chapter 3 waits until the form closes.",
  sentToClient: "Sent to the client. Their supervisor approves it or sends corrections from the client page.",
  correctionsWaiting: "The supervisor asked for changes. Edit the questionnaire or rewrite it from the corrections; your next save starts a new version.",
  responses: (n: number, target: number | null) => (target ? `${n} of ${target} responses` : `${n} responses`),
  formLink: "Form link to share",
  closed: "The form is closed. The responses are on the data request as a data sheet.",
  preview: "Try the online form",
  copyPreview: "Copy preview link",
  previewHint: "Opens the form exactly as respondents will see it. Nothing answered there is saved, so anyone can try it, the supervisor included.",
  responsesTitle: "What respondents said so far",
  downloadResponses: "Download responses (Excel)",
  answeredOf: (n: number, total: number) => `${n} of ${total} answered`,
  mean: (m: number) => `Mean ${m.toFixed(2)}`,
  noOpenAnswers: "No written answers yet.",
  switchToOnline: "Change to online form",
  switchToPrinted: "Change to printed form",
  switchConfirm: (to: "PRINTED" | "ONLINE", approved: boolean) =>
    to === "ONLINE"
      ? approved
        ? "The questions stay the same and the supervisor's approval stands. Next, open the form and share its link; Chapter 3 waits until the form closes."
        : "The questions stay the same. Once the supervisor approves it, you open the form and share its link; Chapter 3 waits until the form closes."
      : approved
        ? "The questions stay the same and the supervisor's approval stands. The form's link stops working, the client prints the Word file, and Chapter 3 can start."
        : "The questions stay the same. The client will print the Word file and hand it to respondents.",
  switchDone: (to: "PRINTED" | "ONLINE") => (to === "ONLINE" ? "It is now an online form." : "It is now a printed questionnaire."),
} as const;

export const CLIENT_TEXT = {
  title: "Your questionnaire",
  intro: "This is the questionnaire for your study. Show it to your supervisor, then tell us what they said.",
  download: "Download questionnaire",
  preview: "Preview the form",
  approved: "My supervisor approved it",
  changes: "My supervisor asked for changes",
  changesNote: "What did your supervisor ask to change?",
  changesFile: "Attach the marked-up copy (optional)",
  sendChanges: "Send corrections",
  thanksApproved: "Thank you. We will carry on with your project.",
  thanksChanges: "Thank you. We are making the corrections and will send you the revised questionnaire.",
  waitingRevision: "We are making your supervisor's corrections.",
  final: "Approved by your supervisor.",
  collecting: "Share this link with your respondents:",
  closedOnline: "The form is closed. Thank you.",
  previewHint: "Your supervisor can try the form from this link. Answers given there are not saved.",
  copyPreview: "Copy preview link",
  nowOnlineTitle: "Your questionnaire is now an online form",
  nowOnline: "Your respondents will answer it online. Once your supervisor has approved it, you will get a link here to share with them.",
  nowPrintedTitle: "Your questionnaire is now a printed form",
  nowPrinted: "Your respondents will answer it on paper. Download it from your project page, print it and hand it to them.",
} as const;

export const PUBLIC_TEXT = {
  submit: "Submit",
  thanks: "Thank you. Your answers have been recorded.",
  alreadyAnswered: "This device has already answered this questionnaire. Thank you.",
  closed: "This questionnaire is no longer taking responses.",
  notFound: "This questionnaire link is not valid.",
  consentAgree: "I have read the letter above and I agree to take part.",
  tooFast: "Too many attempts. Please wait a few minutes and try again.",
  next: "Next",
  back: "Back",
  pageOf: (n: number, total: number) => `Page ${n} of ${total}`,
  consentFirst: "Tick the box to agree to take part, then continue.",
  answerPage: (n: number) => `Answer every question on this page (${n} left).`,
  previewBanner: "Preview. This is the form your respondents will see. Answers given here are not sent or saved.",
  previewDone: "This is the screen respondents see after they submit. Nothing was saved, because this is a preview.",
  previewAgain: "Back to the form",
  previewPrinted: "This questionnaire is now a printed form, so there is no online form to preview.",
} as const;

export const QUESTIONNAIRE_ERRORS = {
  notFound: "No questionnaire has been started for this project.",
  exists: "This project already has a questionnaire.",
  notMode2: STAFF_TEXT.notMode2,
  needsObjectives: STAFF_TEXT.needsObjectives,
  noCorrections: "There are no corrections to work from. Edit it by hand instead.",
  noResponses: "No one has answered the form yet, so there is no data to close it with.",
  closesAt: "Pick a closing date in the future.",
} as const;
