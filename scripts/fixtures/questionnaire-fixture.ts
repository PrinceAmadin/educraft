/** Cynthia's instrument (2026/27), shared by check:questionnaire and check:quality (the annexures). */
import { normaliseContent, AGREEMENT_SCALE, FREQUENCY_SCALE } from "../../src/lib/questionnaire/rules";
import type { QuestionnaireContent } from "../../src/lib/questionnaire/types";

export const QUESTIONNAIRE_OBJECTIVES = [
  "Assess the level of knowledge of infection prevention and control among nurses.",
  "Evaluate the practice of infection prevention and control among nurses.",
];

const stmt = (n: number, prefix: string) => Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i + 1}`, text: `${prefix} statement number ${i + 1} about infection control.` }));

export const QUESTIONNAIRE_FIXTURE: QuestionnaireContent = normaliseContent({
  title: "Questionnaire on knowledge and practice of infection prevention and control among nurses",
  note: "IPC stands for infection prevention and control.",
  consent: {
    address: ["Department of Nursing Science,", "Faculty of Applied Health Sciences,", "Edo State University Iyamho,", "Edo State."],
    body: ["I am an undergraduate student conducting a research project.", "Your participation is entirely voluntary."],
    signatory: "Igbinovia Cynthia",
  },
  sections: [
    {
      kind: "CHOICE",
      title: "Socio-demographic data",
      items: [
        { id: "sex", text: "Sex", options: ["Male", "Female"] },
        { id: "age", text: "Age (years)", options: ["20–29", "30–39", "40–49", "50 and above"] },
        { id: "qual", text: "Highest nursing qualification", options: ["RN", "Post-Basic Certificate", "B.NSc", "Postgraduate"] },
      ],
    },
    { kind: "LIKERT", title: "Knowledge of infection prevention and control", instruction: "Tick the column that shows how far you agree.", objectiveIndex: 0, scale: AGREEMENT_SCALE, items: stmt(10, "K") },
    { kind: "LIKERT", title: "Practice of infection prevention and control", instruction: "Indicate how often you carry out each practice.", objectiveIndex: 1, scale: FREQUENCY_SCALE, items: stmt(10, "P") },
  ],
});

