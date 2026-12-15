/**
 * The journals named for EC-00032, with what research found on 15 Dec 2026. A starting point only:
 * every rule goes in UNCONFIRMED, with no line from the guide, so no paper can be written to one
 * until someone has read it in the journal's own guide. What was not found is left out.
 */
import type { JournalRuleKey, JournalRuleValue } from "../../src/lib/publication/journal-rules";

export const JOURNAL_STARTERS: { name: string; publisher: string; guideUrl: string; note: string; rules: Partial<Record<JournalRuleKey, JournalRuleValue>> }[] = [
  {
    name: "Artificial Intelligence in Medicine",
    publisher: "Elsevier",
    guideUrl: "https://www.sciencedirect.com/journal/artificial-intelligence-in-medicine/publish/guide-for-authors",
    note: "From research on 15 December 2026, not from the guide itself: check each rule. The journal expects something new in the AI method, not only its use.",
    rules: { abstractMaxWords: 250, highlightsMin: 3, highlightsMax: 5, highlightMaxChars: 85, aiDeclaration: "A declaration of AI use goes before the references." },
  },
  {
    name: "Computers in Biology and Medicine",
    publisher: "Elsevier",
    guideUrl: "https://www.sciencedirect.com/journal/computers-in-biology-and-medicine/publish/guide-for-authors",
    note: "Elsevier's own notice says this journal left Web of Science on 17 November 2025. Ask the supervisor whether Web of Science is needed before choosing it.",
    rules: {},
  },
  {
    name: "IEEE Journal of Biomedical and Health Informatics",
    publisher: "IEEE",
    guideUrl: "https://www.embs.org/jbhi/prepare-and-submit-your-manuscript/",
    note: "From research on 15 December 2026: check each rule. Every author needs an ORCID number.",
    rules: { layout: "IEEE", referenceStyle: "IEEE", abstractMaxWords: 250, maxPages: 14, fees: "Pages 9 and 10 cost $250 each; page 11 onwards costs $350 each." },
  },
  {
    name: "Journal of Healthcare Informatics Research",
    publisher: "Springer",
    guideUrl: "https://link.springer.com/journal/41666/submission-guidelines",
    note: "From research on 15 December 2026: check each rule.",
    rules: { referenceStyle: "VANCOUVER", abstractMinWords: 150, abstractMaxWords: 250, abstractHeadings: ["Purpose", "Methods", "Results", "Conclusion"] },
  },
  {
    name: "Neural Computing and Applications",
    publisher: "Springer",
    guideUrl: "https://link.springer.com/journal/521/submission-guidelines",
    note: "Nothing could be confirmed from the publisher. Other websites say it is no longer in Web of Science: check before choosing it.",
    rules: {},
  },
  {
    name: "ABUAD International Journal of Natural and Applied Sciences",
    publisher: "Afe Babalola University",
    guideUrl: "https://journals.abuad.edu.ng/index.php/aijnas/authorguide",
    note: "The COSRED 2027 partner journal. Its page makes no claim to be in Scopus. Similarity must be 20% or less.",
    rules: { referenceStyle: "APA_7TH", abstractMaxWords: 250, titleMaxWords: 22, keywordsMin: 3, keywordsMax: 5, fees: "₦25,000 to ₦30,000" },
  },
];
