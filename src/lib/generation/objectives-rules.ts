/**
 * The rules an objectives list must meet (D3b), whether the drafter wrote it or
 * the COO edited it. Pure (no I/O), so the COO's card can check as they type.
 */

export const MIN_OBJECTIVES = 4;
export const MAX_OBJECTIVES = 5;
export const MAX_OBJECTIVE_CHARS = 250;

/** Removes a leading number or bullet ("1.", "(ii)", "-") and a trailing full stop. */
function tidy(raw: string): string {
  return raw
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(\(?[0-9ivx]{1,4}[.)]|[-*•])\s+/i, "")
    .replace(/[.;]+$/, "")
    .trim();
}

export type ObjectivesCheck = { ok: true; objectives: string[] } | { ok: false; problems: string[] };

export const MAX_AIM_CHARS = 300;
/** How an aim opens (the Chapter 1 prompts' own form; Engineering and build work say "project"). */
export const AIM_OPENING = /^The aim of this (study|project|research) is to [a-z]/i;

export type AimCheck = { ok: true; aim: string } | { ok: false; problems: string[] };

/**
 * The client's own aim and objectives (taken word for word from a chapter or a
 * brief they uploaded, and confirmed by the founder or the COO) are held to a
 * looser rule: their supervisor already approved the wording, and Chapter One
 * must state it exactly, so HQ's own form ("To …", "The aim of this study is
 * to …", four to five) cannot be imposed on it. Only what would break the
 * chapters is refused: nothing there, far too many, duplicates, a runaway line.
 */
export const CLIENT_MIN_OBJECTIVES = 1;
export const CLIENT_MAX_OBJECTIVES = 8;
export const CLIENT_MAX_OBJECTIVE_CHARS = 400;
export const CLIENT_MAX_AIM_CHARS = 500;

export interface ObjectiveRuleOptions {
  /** The aim and objectives are the client's own wording (ProjectBrief.objectivesFromClient). */
  fromClient?: boolean;
}

/**
 * The rules an aim must meet (founder, 30 Sept 2026: every report states one
 * aim before its objectives): exactly one sentence, "The aim of this study is
 * to …" (or project / research), ending with a full stop, at most 300
 * characters. A missing final full stop is added rather than refused.
 */
export function validateAim(raw: unknown, opts: ObjectiveRuleOptions = {}): AimCheck {
  let aim = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
  if (!aim) return { ok: false, problems: ["Write the aim: one sentence starting \"The aim of this study is to\"."] };
  if (!/[.!?]$/.test(aim)) aim = `${aim}.`;
  if (opts.fromClient) {
    const problems: string[] = [];
    if (aim.length > CLIENT_MAX_AIM_CHARS) problems.push(`The aim is over ${CLIENT_MAX_AIM_CHARS} characters.`);
    if (aim.length < 20) problems.push("The aim is too short to state what the study will achieve.");
    return problems.length ? { ok: false, problems } : { ok: true, aim };
  }
  const problems: string[] = [];
  if (!AIM_OPENING.test(aim)) problems.push("The aim should begin \"The aim of this study is to\" (or \"project\" / \"research\") and a verb.");
  // A second sentence: a full stop followed by a space and a capital letter, other than common abbreviations.
  if (/[.!?]\s+[A-Z]/.test(aim.replace(/\b(e\.g|i\.e|etc|vs|Dr|Mr|Mrs|No)\.\s/gi, "$1 "))) problems.push("The aim should be one sentence.");
  if (aim.length > MAX_AIM_CHARS) problems.push(`The aim is over ${MAX_AIM_CHARS} characters.`);
  if (aim.length < 40) problems.push("The aim is too short to state what the study will achieve.");
  return problems.length ? { ok: false, problems } : { ok: true, aim };
}

/**
 * The rules an objectives list must meet, whether the drafter wrote it or the
 * COO edited it: 4 to 5, each "To …", one sentence, at most 250 characters,
 * no repeats. Pure: used by the drafter, the card and the approval.
 */
export function validateObjectives(raw: unknown, opts: ObjectiveRuleOptions = {}): ObjectivesCheck {
  const list = Array.isArray(raw) ? raw : [];
  const objectives = list.map((o) => (typeof o === "string" ? tidy(o) : "")).filter(Boolean);
  const problems: string[] = [];
  if (opts.fromClient) {
    if (objectives.length < CLIENT_MIN_OBJECTIVES || objectives.length > CLIENT_MAX_OBJECTIVES) {
      problems.push(`Keep ${CLIENT_MIN_OBJECTIVES} to ${CLIENT_MAX_OBJECTIVES} objectives (there ${objectives.length === 1 ? "is" : "are"} ${objectives.length}).`);
    }
    objectives.forEach((o, i) => {
      if (o.length > CLIENT_MAX_OBJECTIVE_CHARS) problems.push(`Objective ${i + 1} is over ${CLIENT_MAX_OBJECTIVE_CHARS} characters.`);
      if (o.length < 10) problems.push(`Objective ${i + 1} is too short to state an aim.`);
    });
    const seenClient = new Set<string>();
    objectives.forEach((o, i) => {
      const key = o.toLowerCase();
      if (seenClient.has(key)) problems.push(`Objective ${i + 1} repeats an earlier one.`);
      seenClient.add(key);
    });
    return problems.length ? { ok: false, problems } : { ok: true, objectives };
  }
  if (objectives.length < MIN_OBJECTIVES || objectives.length > MAX_OBJECTIVES) {
    problems.push(`Give ${MIN_OBJECTIVES} to ${MAX_OBJECTIVES} objectives (there ${objectives.length === 1 ? "is" : "are"} ${objectives.length}).`);
  }
  objectives.forEach((o, i) => {
    if (!/^To [a-z]/i.test(o)) problems.push(`Objective ${i + 1} should begin with "To" and a verb.`);
    if (o.length > MAX_OBJECTIVE_CHARS) problems.push(`Objective ${i + 1} is over ${MAX_OBJECTIVE_CHARS} characters.`);
    if (o.length < 15) problems.push(`Objective ${i + 1} is too short to state an aim.`);
  });
  const seen = new Set<string>();
  objectives.forEach((o, i) => {
    const key = o.toLowerCase();
    if (seen.has(key)) problems.push(`Objective ${i + 1} repeats an earlier one.`);
    seen.add(key);
  });
  return problems.length ? { ok: false, problems } : { ok: true, objectives };
}
