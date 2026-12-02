/**
 * A small fixture journal paper, shared by `npm run check:publication`.
 *
 * It is deliberately shaped to exercise everything the publication builder does differently from a
 * report: five numbered sections with lettered subheads, two equations that must come out (1) and
 * (2) in ONE sequence across two different sections, a narrow table that fits in a column, an EIGHT-column
 * table that cannot (seven is the most a 4932-twip column holds) and so is laid across the page, a figure, and a reference list that
 * closes the paper inside the columns rather than on a fresh page.
 */
import type { AssemblyInput } from "../../src/lib/assembly/assemble";

export const PUBLICATION_REFS = [
  {
    title: "Mobile money adoption among Lagos traders",
    proposedTitle: "",
    authors: "Okafor, C.; Musa, A.; Eze, B.",
    year: 2020,
    journal: "Journal of African Business",
    doi: "10.1/okafor",
  },
  {
    title: "Fees and trust in digital payments",
    proposedTitle: "",
    authors: "Adeyemi, T.; Bello, K.",
    year: 2019,
    journal: "African Journal of Economic Review",
    doi: "10.1/adeyemi",
  },
  {
    title: "Women traders and mobile wallets",
    proposedTitle: "",
    authors: "Musa, A.; Ibrahim, S.; Lawal, K.",
    year: 2021,
    journal: "Gender and Development",
    doi: "10.1/musa",
  },
  {
    title: "Never cited in the paper",
    proposedTitle: "",
    authors: "Zubair, Z.",
    year: 2018,
    journal: "Nowhere Review",
    doi: "10.1/zubair",
  },
];

/** The paper's five sections, in the same markup the generator writes for a chapter. */
export function publicationSections(): AssemblyInput["chapters"] {
  const s = (n: number, body: string) => ({ number: n, text: body });
  return [
    s(
      1,
      `[H2] Introduction\nMobile money has changed how traders in Lagos pay suppliers (Okafor et al., 2020). Adoption rose fastest among women traders (Musa *et al.*, 2021).\n\n[H3] study context\nAdeyemi and Bello (2019) found that fees fell after agent networks widened.`,
    ),
    s(
      2,
      `[H2] Method\nThe sample size follows Equation (3.1).\n\n[EQ] n = N / (1 + N e² ) | 3.1 [/EQ]\n\n[TABLE] Table 1: Distribution of the Sample\n| Market | Sample |\n|---|---|\n| Balogun | 120 |\n| Mile 12 | 96 |\n[/TABLE]`,
    ),
    s(
      3,
      `[H2] Results\nThe estimated effect follows Equation (3.2).\n\n[EQ] Y = β0 + β1 X + μ | 3.2 [/EQ]\n\n[TABLE] Table 2: Regression Results Across Every Market Surveyed\n| Market | Traders | Coefficient | Std. error | t | p-value | R squared | Decision |\n|---|---|---|---|---|---|---|---|\n| Balogun | 120 | -0.21 | 0.09 | -2.33 | 0.032* | 0.41 | Rejected |\n| Mile 12 | 96 | -0.18 | 0.07 | -2.57 | 0.011* | 0.38 | Rejected |\n[/TABLE]`,
    ),
    s(
      4,
      `[H2] Discussion\nThe finding agrees with Okafor et al. (2020).\n\n[FIG] [FIGURE PLACEHOLDER: adoption curve by market] | Figure 1: Adoption Curve by Market (Field Survey, 2026) [/FIG]`,
    ),
    s(
      5,
      `[H2] Conclusion\nFees remain the binding constraint on adoption (Adeyemi & Bello, 2019).`,
    ),
  ];
}

export function publicationInput(): AssemblyInput {
  return {
    projectCode: "EC-PUB-CHECK",
    title: "Mobile Money Adoption Among Market Traders in Lagos",
    student: { name: "Ada Obi", matric: "190404001" },
    university: "University of Lagos",
    faculty: "Management Sciences",
    department: "Business Administration",
    supervisor: "Dr. K. Bello",
    hod: null,
    submission: new Date("2026-10-15T12:00:00Z"),
    dedication: { type: "God", details: null },
    acknowledgementNote: null,
    mode: 2,
    section: "BUSINESS",
    referencingStyle: "APA_7TH",
    citationPlacement: "NOT_APPLICABLE",
    thematicTitles: { chapter3: null, chapter4: null },
    chapters: publicationSections(),
    references: PUBLICATION_REFS,
    // A paper has no preliminary pages: the gate's PN1, TOC and list rules are N/A for free.
    includePrelims: false,
    documentFormat: "PUBLICATION",
    paper: {
      authors: ["Ada Obi", "K. Bello"],
      affiliation:
        "Department of Business Administration, University of Lagos, Nigeria",
      correspondingEmail: "ada.obi@example.ac.ng",
      abstract:
        "This study examines mobile money adoption among market traders in Lagos. A survey of 216 traders across two markets was analysed by ordinary least squares. Transaction fees were found to reduce adoption significantly, while trust in agents raised it. The paper concludes that fee policy, rather than agent density, is the binding constraint.",
      keywords: [
        "mobile money",
        "adoption",
        "market traders",
        "Lagos",
        "transaction fees",
      ],
    },
  };
}
