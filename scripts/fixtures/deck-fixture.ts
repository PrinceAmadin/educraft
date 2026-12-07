/**
 * A complete fixture deck for `check:deck`: a made-up final year project
 * defence that uses every slide kind, with a long list (to force a split), a
 * long table (to force a split) and one figure. Numbers here are the
 * fixture's own; nothing is anyone's real research.
 */

import type { SlideSpec } from "../../src/lib/presentation/slide-types";

export const FIXTURE_FIGURE_KEY = "media/image1.png";

export const DECK_FIXTURE: SlideSpec[] = [
  {
    kind: "cover",
    subtitle: "Final year project defence",
    title: "Solar-powered cold storage for tomato farmers in Kano State",
    presenter: "Presented by Amina Yusuf (ENG/2019/0412)",
    supervisor: "Supervised by Dr. B. O. Adeyemi",
    institution: "Department of Mechanical Engineering, University of Benin",
    date: "December 2026",
    notes: "Good morning. My project designs and tests a solar-powered cold room for tomato farmers who lose much of their harvest to heat.",
  },
  {
    kind: "contents",
    items: ["Background and problem", "Aim and objectives", "Methodology", "Design of the cold room", "Results", "Conclusion and recommendations"],
  },
  { kind: "section", number: "01", title: "Background and problem", line: "Why tomatoes spoil before they reach the market" },
  {
    kind: "bullets",
    kicker: "Background",
    title: "The problem",
    lead: "Most tomato farmers in Kano State sell within days because they have no way to keep the harvest cool.",
    bullets: [
      "Post-harvest losses on the fixture farms reached 42% in the dry season",
      "Grid electricity reaches few of the farming communities studied",
      "Diesel-powered cold rooms cost more to run than small farmers earn from storage",
      "Evaporative coolers lose effect when the air is humid",
      "No study in the region has tested a solar cold room sized for a farmers' cooperative",
      "Farmers sell at the lowest price of the season because they cannot wait",
      "Traders set the price at the farm gate when supply is highest",
    ],
    notes: "These points come from Chapter One and from the survey of the cooperative.",
  },
  {
    kind: "objectives",
    kicker: "Aim and objectives",
    title: "What the study set out to do",
    aim: "The aim of this project is to design, build and test a solar-powered cold room for a tomato farmers' cooperative.",
    items: [
      "To size the cooling load for 500 kg of tomatoes at the cooperative's site",
      "To design the photovoltaic and battery system that meets that load",
      "To build the cold room and measure its inside temperature over 14 days",
      "To compare tomato losses in the cold room with ambient storage",
    ],
  },
  {
    kind: "process",
    kicker: "Methodology",
    title: "How the work was done",
    steps: [
      { label: "Load estimate", detail: "Heat gain through walls, product and air changes" },
      { label: "System sizing", detail: "Panels, batteries and inverter from the daily load" },
      { label: "Construction", detail: "Insulated room with a DC compressor" },
      { label: "Field test", detail: "Fourteen days of temperature logging" },
      { label: "Loss comparison", detail: "Weighed samples against ambient storage" },
    ],
  },
  {
    kind: "figure",
    kicker: "Design",
    title: "System block diagram",
    imageKey: FIXTURE_FIGURE_KEY,
    caption: "Figure 3.2 · Solar array, charge controller, battery bank and DC compressor",
    points: ["The array charges the batteries by day", "The batteries run the compressor at night", "A controller cuts the load below 20% charge"],
  },
  {
    kind: "kpi",
    kicker: "Results",
    title: "Headline results",
    stats: [
      { value: "6.8 °C", label: "Average inside temperature over 14 days" },
      { value: "11%", label: "Tomato loss in the cold room" },
      { value: "42%", label: "Tomato loss in ambient storage" },
    ],
    note: "The cold room kept the produce below 8 °C on every day of the test.",
  },
  {
    kind: "chart",
    kicker: "Results",
    title: "Inside temperature by day",
    chartType: "line",
    categories: ["Day 1", "Day 2", "Day 3", "Day 4", "Day 5", "Day 6", "Day 7"],
    series: [
      { name: "Cold room (°C)", values: [7.2, 6.9, 6.7, 6.8, 6.6, 6.9, 7.0] },
      { name: "Ambient (°C)", values: [33.1, 34.0, 34.6, 33.8, 35.2, 34.1, 33.5] },
    ],
    caption: "Table 4.2 · Daily mean temperature inside the cold room and outside",
    takeaway: "The room held a steady 6.6 to 7.2 °C while the air outside stayed above 33 °C.",
  },
  {
    kind: "chart",
    kicker: "Results",
    title: "Tomato loss after seven days",
    chartType: "column",
    categories: ["Cold room", "Ambient"],
    series: [{ name: "Loss (%)", values: [11, 42] }],
    caption: "Table 4.4 · Share of tomatoes lost to spoilage after seven days",
  },
  {
    kind: "table",
    kicker: "Results",
    title: "Energy balance",
    header: ["Day", "PV yield (kWh)", "Load (kWh)", "Battery at dawn (%)"],
    rows: [
      ["1", "6.1", "4.8", "71"],
      ["2", "5.8", "4.7", "68"],
      ["3", "6.3", "4.9", "74"],
      ["4", "4.9", "4.8", "61"],
      ["5", "6.0", "4.6", "70"],
      ["6", "6.2", "4.7", "73"],
      ["7", "5.5", "4.8", "66"],
      ["8", "6.4", "4.9", "75"],
      ["9", "6.1", "4.7", "72"],
      ["10", "5.9", "4.8", "69"],
    ],
    caption: "Table 4.3 · Daily solar yield, cooling load and battery state of charge",
  },
  {
    kind: "statement",
    kicker: "The problem",
    title: "Why tomatoes rot before they sell",
    statement: "Up to 42% of the tomatoes harvested in Kano are lost before they reach a buyer, most of them to heat in the first three days.",
    support: "Field survey of 60 farmers, Chapter One",
  },
  {
    kind: "figures",
    kicker: "Construction",
    title: "Building the cold room",
    images: [
      { imageKey: FIXTURE_FIGURE_KEY, caption: "Insulated walls before cladding" },
      { imageKey: FIXTURE_FIGURE_KEY, caption: "The DC compressor mounted" },
      { imageKey: FIXTURE_FIGURE_KEY, caption: "Panels on the roof frame" },
    ],
    takeaway: "Built from locally available materials in three weeks.",
  },
  {
    kind: "cards",
    kicker: "Significance",
    title: "What the study gives",
    cards: [
      { heading: "Farmers", text: "A cold room a cooperative can own and run without fuel." },
      { heading: "Engineers", text: "A tested sizing method for solar cold rooms in the Sahel." },
      { heading: "Policy", text: "Evidence for funding shared cold rooms in rural markets." },
    ],
  },
  {
    kind: "comparison",
    kicker: "Discussion",
    title: "Against the alternatives",
    left: { heading: "Solar cold room", points: ["No fuel cost after installation", "Holds 6 to 8 °C day and night", "Serves 500 kg at a time"] },
    right: { heading: "Diesel cold room", points: ["Fuel is the largest running cost", "Depends on fuel supply", "Noise and fumes on the farm"] },
  },
  {
    kind: "bullets",
    kicker: "Conclusion",
    title: "Conclusion and recommendations",
    bullets: [
      "A 2.4 kW solar array with 10 kWh of storage keeps 500 kg of tomatoes below 8 °C",
      "Loss fell from 42% to 11% over seven days",
      "Cooperatives should share one cold room between nearby farms",
      "Further work should test the room through the rainy season",
    ],
  },
  { kind: "closing", title: "Thank you", line: "Questions are welcome" },
];
