/**
 * The acknowledgement's rules (founder, 15 Dec 2026). The preliminary pages are what a supervisor
 * reads first, and the same stock thanks ("patient guidance, constructive criticism and scholarly
 * direction") stood in report after report, because the prompt gave that sentence as its example.
 * "If you must acknowledge, at least do it right and be specific."
 *
 * Read by the page writer (which asks again when a draft breaks them), the Report tab's card and the
 * quality gate's scan, so the three cannot disagree. Pure.
 */

/** Banned in an acknowledgement. `label` is what staff and the writer are shown. */
export const STOCK_THANKS: readonly { label: string; pattern: RegExp }[] = [
  { label: "unwavering", pattern: /\bunwavering(?:ly)?\b/i },
  { label: "constructive criticism", pattern: /\bconstructive\s+(?:criticisms?|feedback)\b/i },
  { label: "invaluable", pattern: /\binvaluabl[ey]\b/i },
  // "patients" (people treated in a hospital) is a nursing report's ordinary word and stays.
  { label: "patient / patience", pattern: /\bpatient(?:ly)?\b|\bpatience\b/i },
  { label: "scholarly", pattern: /\bscholarly\b/i },
  // Lower case only: Foster is a surname. A foster parent is a person, not a figure of speech.
  { label: "fostering", pattern: /\bfoster(?:ing|ed|s)?\b(?!\s+(?:mother|father|parents?|family|home|care)\b)/ },
];

export function stockThanks(text: string): string[] {
  return STOCK_THANKS.filter((s) => s.pattern.test(text)).map((s) => s.label);
}

/**
 * The standard to write to: from a report of the founder's own that was approved. Names are taken
 * out. It is shown for how specific it is; its sentences must never be reused, or it becomes the next
 * stock acknowledgement (`copiedFromExample` enforces that).
 */
export const ACK_EXAMPLE = [
  "All glory, honour and praise belong to the Lord God Almighty for the strength He provided to complete this project. The Holy Spirit led and guided us even when we had no faith in the possibility of completion. We came to Him in tears and in prayer, and He heard our cry. To God be all the glory.",
  "We express our deepest gratitude to our project supervisor, (name), for the relentless push he gave us to always attain perfection no matter what it takes. He stretched us to our limit, but growth and greater wisdom were produced in the end. Because of his motivation and detail oriented nature, we carried the mindset of perfection in building this project, and that mindset shaped not only the work but ourselves as engineers.",
  "We sincerely appreciate the Head of Department, (name), who followed us up throughout the project and offered his expertise in RF design and system requirements. His help was always rendered when requested, and we are deeply grateful for the guidance and support he provided toward the completion of this work.",
  "We thank all the lecturers of the Department for taking the time to teach and impact us beyond great academic standards, equipping us to become both competent and passionate engineers in the future.",
  "To our families, we owe a debt of gratitude that words cannot fully express. To (names) and to (names), thank you for believing in us and for the support you gave throughout our academic journey, without which we may not have had the privilege of taking on this project. A special acknowledgement goes to our wonderful siblings and our amazing friends for their constant encouragement.",
].join("\n\n");

const COPY_WORDS = 7;
const wordsOf = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
const runsOf = (words: string[]) => words.slice(0, Math.max(0, words.length - COPY_WORDS + 1)).map((_w, i) => words.slice(i, i + COPY_WORDS).join(" "));
const EXAMPLE_RUNS = new Set(runsOf(wordsOf(ACK_EXAMPLE)));

/** The first run of seven words lifted from the example, unless the client wrote those words, else null. */
export function copiedFromExample(text: string, clientNote = ""): string | null {
  const theirs = new Set(runsOf(wordsOf(clientNote)));
  return runsOf(wordsOf(text)).find((r) => EXAMPLE_RUNS.has(r) && !theirs.has(r)) ?? null;
}

/** What is wrong with a draft, worded for the writer. Empty = keep it. */
export function acknowledgementProblems(text: string, clientNote = ""): string[] {
  const out: string[] = [];
  if (!text.trim()) return ["The acknowledgement came back empty."];
  const stock = stockThanks(text);
  if (stock.length) out.push(`These banned words are in it: ${stock.join(", ")}. Say what the person actually did instead; do not swap in a synonym.`);
  const copied = copiedFromExample(text, clientNote);
  if (copied) out.push(`"${copied}" is copied from the example. The example shows how specific to be; its sentences belong to another student.`);
  if (/\bthe (?:researcher|author)\b/i.test(text)) out.push('It says "the researcher" or "the author". The student is speaking: use I (or we for joint work).');
  const guessed = guessedPronoun(text, clientNote);
  if (guessed) out.push(`It calls someone "${guessed}", but nothing we were told says whether they are a man or a woman. Use their name and title, or reword.`);
  return out;
}

/** A gendered word for a person, when neither the client's note nor anyone's title says which. God's "He" and "His" are capitalised and never counted. */
const PRONOUN = /\b(?:he|him|his|himself|[Ss]he|[Hh]er|hers|herself)\b/;
const GENDER_KNOWN = /\b(?:he|him|his|she|her|hers|mr|mrs|miss|ms|father|mother|dad|daddy|mum|mummy|mom|brother|sister|husband|wife|uncle|aunt|aunty|son|daughter|grandfather|grandmother)\b/i;
function guessedPronoun(text: string, clientNote: string): string | null {
  if (GENDER_KNOWN.test(clientNote) || /\b(?:Mr|Mrs|Miss|Ms)\b/.test(text)) return null;
  return PRONOUN.exec(text)?.[0] ?? null;
}

/** Under this many words a note lists people without saying what they did ("supervisor, family, friends"). */
export const THIN_NOTE_WORDS = 20;
export const isThinNote = (note: string | null | undefined) => {
  // The form's own headings ("Supervisor: …") are not something the client said.
  const said = ACK_QUESTIONS.reduce((t, q) => t.split(`${q.heading}: `).join(""), note ?? "");
  return wordsOf(said).length < THIN_NOTE_WORDS;
};

/** The length follows what the client told us: asking for 200 words about nothing is what produces filler. */
export const ackLength = (note: string | null | undefined) => (isThinNote(note) ? { lo: 60, hi: 130 } : { lo: 180, hi: 320 });

// ─── The order form's questions ──────────────────────────────────────────────

export const ACK_QUESTIONS = [
  { key: "ackSupervisor", heading: "Supervisor", label: "Your supervisor", hint: "What did they do that helped you most?", placeholder: "e.g. He made me redo my design three times until it worked, and always picked my calls" },
  { key: "ackStaff", heading: "Head of Department and lecturers", label: "Your HOD or a lecturer who helped", hint: "Their name, and what they did", placeholder: "e.g. Dr. Bello let us use the laboratory at weekends" },
  { key: "ackFamily", heading: "Family", label: "Your family", hint: "Their names, and what each one did for you", placeholder: "e.g. My mother, Mrs. Grace Okafor, sold provisions to pay my fees" },
  { key: "ackOthers", heading: "God, friends and others", label: "God, friends or anyone else", hint: "Names, and what you are thanking them for", placeholder: "e.g. God, for healing me in 300 level. Tunde, who read my drafts" },
] as const;
export type AckAnswers = Partial<Record<(typeof ACK_QUESTIONS)[number]["key"], string | null>>;

/** The answers as the one note HQ stores and staff edit: "Supervisor: …", a line each. Null when all are blank. */
export function composeAckNote(answers: AckAnswers, earlier?: string | null): string | null {
  const lines = ACK_QUESTIONS.flatMap((q) => (answers[q.key]?.trim() ? [`${q.heading}: ${answers[q.key]!.trim()}`] : []));
  return [earlier?.trim(), ...lines].filter(Boolean).join("\n") || null;
}
