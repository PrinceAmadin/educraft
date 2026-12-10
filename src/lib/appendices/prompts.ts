/**
 * The appendix writer's prompts (10 Dec 2026). Pure: `check:appendices` prints and tests them.
 *
 * The system prompt holds the house rules and the approved chapters (cached: the first call writes
 * the cache, the others read it); the user prompt holds one appendix's brief. Every brief draws only
 * on what the chapters say: an appendix never adds a finding, a figure, a feature or a participant
 * the report does not have.
 */

import { MODE_NAMES, type ResearchModeNumber, type SectionKey } from "@/lib/generation/department-map";
import type { WrittenKind } from "./rules";

export interface AppendixPromptContext {
  title: string;
  department: string;
  university: string;
  student: string;
  section: SectionKey | null;
  mode: number | null;
  aim: string | null;
  objectives: string[];
  chapters: { number: number; text: string }[];
}

const FORMAT = `THE APPENDIX TEXT FORMAT (write the body in exactly this format, nothing else):
- A paragraph is plain text; a blank line ends it.
- "## Sub-heading" starts a sub-heading (Sentence case).
- "- item" is a bullet; "1. item" is a numbered item (each on its own line).
- A table is lines of cells between pipes, the first line its header row, with "Table: caption" on the line before it:
  Table: Test cases for the login module
  | Test ID | Description | Expected result |
  | TC-01 | Log in with a valid username and password | The dashboard opens |
- A code listing is fenced with three backticks, the language and the file name after the opening fence:
  \`\`\`python app.py
  ...
  \`\`\`
- No markdown bold or italics, no HTML, no emoji, no "Appendix A" in the body (HQ letters the appendices itself).`;

export const WRITTEN_APPENDIX_BRIEFS: Record<WrittenKind, { summary: string; brief: string }> = {
  CONSENT_LETTER: {
    summary: "The letter of informed consent given to each participant.",
    brief: `Write the letter of informed consent the researcher gave each participant before an interview.
Address it "Dear Participant". Say who the researcher is (the student named above, of the department and university named above), the title of the study, why the participant was chosen in the words Chapter Three uses, what taking part involves (the interview Chapter Three describes, its length if Chapter Three gives one, and whether it was recorded), that taking part is voluntary and they may stop at any time without giving a reason, how their identity is kept confidential and how the records are kept, and that the findings are used for the project only.
End with a consent statement the participant signs: "I have read the information above and agree to take part in this study." followed by lines for the participant's signature and date, and the researcher's signature and date.
Use [RESEARCHER'S PHONE NUMBER] where a phone number belongs. Never give an ethics approval number, a committee's decision or a date the chapters do not state.`,
  },
  INTERVIEW_GUIDE: {
    summary: "The interview guide: an introduction, then open questions and probes for each objective.",
    brief: `Write the interview guide the study used.
Start with a short introduction the researcher reads to the participant (who the researcher is, the purpose of the interview, that it is voluntary and confidential).
Then a "## Section A: Background of the participant" with three to five numbered questions about the participant's role and experience, as relevant to the people Chapter Three says were interviewed.
Then one sub-heading per research objective, in the order of the objectives, each with four to six numbered OPEN questions that would draw out what that objective needs, and one or two probes under each where useful (as "- Probe: ..."). Word the questions plainly, one idea each, never leading.
End with a closing question ("Is there anything else you would like to add?") and a line thanking the participant.
Do not write any answer, quotation or finding.`,
  },
  VARIABLE_DEFINITIONS: {
    summary: "Every variable in the model: its code, what it measures, its unit, its source and the period.",
    brief: `Write the definition of the variables and the data sources.
One table, "Table: Definition and measurement of variables", with the columns Variable | Code | Description and measurement | Unit | Source | Period. One row for every variable Chapter Three's model specification and Chapter Four's estimation use (the dependent variable first), with the code exactly as the model writes it.
Under it, one paragraph per data source the chapters name (the World Bank's World Development Indicators, the Central Bank of Nigeria's Statistical Bulletin, and so on), saying which variables came from it.
Take every unit, period and source from the chapters. Where the chapters do not give one, write "As stated in Chapter Three" rather than inventing it.`,
  },
  SAMPLE_CALCULATIONS: {
    summary: "The worked steps behind the calculations whose results the chapters report.",
    brief: `Write the sample calculations: the worked steps behind the calculations whose RESULTS Chapters Three and Four already report (the sample size by Yamane's or Cochran's formula, a design calculation such as a resistor value, a load, a power rating or a beam size, a concentration, a yield or a percentage).
For each calculation: a "## Sub-heading" naming it, the formula on its own line, what each symbol stands for with its value, the substitution, and the result, ending with the result exactly as the chapter reports it.
Use only the values the chapters give. Never introduce a reading, a measurement or a result the chapters do not have. If the chapters report no calculation at all, write the one calculation the method most plainly rests on, using the chapters' own values.`,
  },
  TEST_CASES: {
    summary: "The full table of the system's test cases, from the testing Chapter Four reports.",
    brief: `Write the system test cases in full.
One table per module Chapter Four tests (in Chapter Four's order), each "Table: Test cases for the <module> module", with the columns Test ID | Test description | Input | Expected result | Actual result | Status. Number the tests TC-01, TC-02 and so on across the whole appendix.
Every test must test a feature Chapters Three and Four describe. The actual result and the status are what Chapter Four reports; where Chapter Four reports a module as working without listing its tests, the actual result is "As expected" and the status "Passed". Never report a failure, a defect or a figure Chapter Four does not.
Open with one short paragraph saying what the tests cover, and end with one paragraph summarising how many tests were run and passed.`,
  },
  SOURCE_CODE: {
    summary: "Listings of the key modules Chapters 3 and 4 describe (the client sent no code). Checked by the specialist.",
    brief: `The client sent no program code, so write listings of the KEY modules of the system exactly as Chapters Three and Four describe it: in the language, framework and database the chapters name (if they name none, the most usual choice for the system they describe), with the modules, functions, tables and screens the chapters name.
Write three to six listings: typically the data model or database schema, the main logic (the algorithm or the core module the study is about), and one or two of the main screens or routes. Each listing is a complete, plausible file of 30 to 120 lines, with a short comment at the top saying what it does, before it a one-sentence paragraph introducing it.
No passwords, keys or personal data in the code (use placeholders such as "YOUR_DATABASE_PASSWORD"). Do not describe features the chapters do not have.`,
  },
  USER_MANUAL: {
    summary: "The installation and user guide for the system Chapters 3 and 4 describe.",
    brief: `Write the user manual for the system.
"## System requirements": the hardware and software Chapter Three (or Chapter Four) gives; nothing more.
"## Installation": numbered steps to set the system up (install the software named, set up the database, run the system), in the order they are done.
"## Using the system": one sub-section per module or screen Chapters Three and Four describe, each a short paragraph and numbered steps saying what the user does and what the system shows. Where the chapters show a screenshot of that screen, say "(see the screenshots in Chapter Four)".
"## Troubleshooting": three to five problems a user could meet with this system and what to do about each.
Every feature, screen and requirement named must be one the chapters describe. Write to a user who did not build the system.`,
  },
};

/** The system prompt: who writes, the rules, the report's facts and its approved chapters (cached). */
export function appendixSystemPrompt(ctx: AppendixPromptContext): string {
  const mode = ctx.mode && ctx.mode in MODE_NAMES ? `Mode ${ctx.mode} (${MODE_NAMES[ctx.mode as ResearchModeNumber]})` : "not set";
  const chapters = ctx.chapters
    .filter((c) => c.number !== 2) // the literature review has nothing an appendix draws on
    .map((c) => `===== CHAPTER ${c.number} =====\n${c.text.trim()}`)
    .join("\n\n");
  return `You write the appendices of a Nigerian undergraduate or postgraduate project report, for EduCraft. The report's chapters are written and approved; an appendix supports them and must agree with them exactly.

RULES
1. Draw everything from the approved chapters below. Never add a finding, a figure, a reading, a participant's words, a feature, a module or a source the chapters do not have.
2. British English, formal and plain. No emoji, no exclamation marks, no rhetorical questions outside an interview guide's questions.
3. Do not write "Appendix A" or any letter: HQ letters the appendices.
4. No sentence-separating dashes; use commas or full stops.
5. Use the names, codes, units and numbers exactly as the chapters write them.

THE REPORT
Title: ${ctx.title}
Student: ${ctx.student}
Department: ${ctx.department || "not given"}
University: ${ctx.university || "not given"}
Research mode: ${mode}
Aim: ${ctx.aim ?? "as stated in Chapter One"}
Objectives:
${ctx.objectives.length ? ctx.objectives.map((o, i) => `${i + 1}. ${o}`).join("\n") : "as stated in Chapter One"}

${FORMAT}

THE APPROVED CHAPTERS (Chapter Two, the literature review, is left out)
${chapters}`;
}

/** The user prompt for one appendix; `previous` lists what was wrong with the last attempt. */
export function appendixUserPrompt(kind: WrittenKind, previous: string[] | null): string {
  const again = previous?.length ? `\n\nYOUR LAST ATTEMPT WAS REFUSED:\n${previous.map((p) => `- ${p}`).join("\n")}\nWrite it again without these problems.` : "";
  return `Write this appendix.

${WRITTEN_APPENDIX_BRIEFS[kind].brief}

Give a short title in Sentence case (for example "Interview guide"), and the body in the appendix text format. Record it with the record_appendix tool.${again}`;
}
