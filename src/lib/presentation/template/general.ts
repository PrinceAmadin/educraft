/**
 * EduCraft's "PowerPoint General Template" (founder's own file), slide by slide.
 * Ids are the shape ids inside each slide of the original. Slides left out: the
 * training slides (1 to 4, 71), the circle-blob slide (26), the video-player
 * mock (20), the laptop mocks (6, 42), boxed or ringed ones (13, 25, 44, 46,
 * 55) and exact repeats (47, 48, 67).
 *
 * Pure, browser-safe.
 */

import type { DeckTemplate, TemplateLayout } from "./types";

const ROWS3 = { min: 2, max: 4 } as const;

const LAYOUTS: TemplateLayout[] = [
  // ── Covers, contents, closing ───────────────────────────────────────
  { id: "cover-chevron", slide: 9, family: "chevron", side: "right", title: { id: 3, box: [0.75, 1.55, 5.35, 2.75], align: "l", size: 34 }, photos: [4], para: { text: 17, box: [0.75, 4.95, 5.2, 2.0], size: { max: 18, min: 14 } }, region: undefined, move: { 2: [0.75, 4.42, 3.6, 0.42] }, roles: ["cover"] },
  { id: "contents-pentagon", slide: 10, family: "pentagon", side: "left", title: { id: 14, box: [8.0, 0.75, 4.6, 0.9], align: "l" }, photos: [20], region: { flow: "rows", box: [8.0, 1.95, 4.8, 4.7], proto: { num: 2, text: 4 }, gutter: 0.75 }, items: { min: 3, max: 7 }, drop: [22, 11, 12, 13], roles: ["contents"] },
  { id: "closing-sky", slide: 34, family: "band", side: "full", title: { id: 7, box: [1.2, 4.25, 11, 1.0], align: "l", ink: "light", size: 44 }, photos: [5], para: { text: 3, box: [1.2, 5.3, 11, 1.1], size: { max: 20, min: 16 }, ink: "light" }, drop: [4], roles: ["closing"] },

  // ── Points beside one photograph ────────────────────────────────────
  { id: "rows-slant", slide: 12, family: "slant-bars", side: "right", title: { id: 17, box: [0.75, 0.5, 5.9, 1.0], align: "l" }, photos: [9], region: { flow: "rows", box: [0.75, 1.75, 5.35, 5.1], proto: { num: 8, head: 6, text: 5 }, gutter: 0.85 }, items: ROWS3, numbered: true, roles: ["points"] },
  { id: "rows-twin", slide: 15, family: "twin-panels", side: "right", title: { id: 17, box: [0.75, 0.45, 11.6, 0.9], align: "l" }, photos: [54, 61], region: { flow: "rows", box: [0.75, 1.65, 6.2, 5.2], proto: { num: 4, head: 3, text: 2 }, gutter: 0.95 }, items: ROWS3, numbered: true, roles: ["points"] },
  { id: "rows-cards", slide: 17, family: "leaf", side: "left", title: { id: 6, box: [0.75, 0.4, 11.6, 0.9], align: "l" }, photos: [29], region: { flow: "rows", box: [4.8, 1.5, 7.75, 5.35], proto: { num: 12, head: 17, text: 16, card: 11 }, gutter: 1.1, pad: 0.16 }, items: { min: 2, max: 3 }, numbered: true, roles: ["points"] },
  { id: "rows-rounded", slide: 21, family: "rounded-window", side: "right", title: { id: 7, box: [0.75, 0.45, 11.6, 0.9], align: "l" }, photos: [8], region: { flow: "rows", box: [0.75, 1.6, 6.1, 5.25], proto: { num: 5, head: 4, text: 2 }, gutter: 0.95 }, items: ROWS3, numbered: true, roles: ["points"] },
  { id: "rows-diamond", slide: 23, family: "diamond", side: "right", title: { id: 16, box: [0.75, 0.45, 6.4, 0.9], align: "l" }, photos: [11], region: { flow: "rows", box: [0.75, 1.75, 6.2, 5.1], proto: { text: 2 } }, items: { min: 2, max: 4 }, drop: [26, 23, 39, 45, 6, 7, 8, 37], roles: ["points"] },
  { id: "grid-polaroid", slide: 24, family: "polaroid", side: "right", title: { id: 6, box: [0.9, 0.75, 6.8, 1.1], align: "l" }, photos: [17], region: { flow: "grid", box: [0.9, 2.15, 6.9, 4.6], proto: { head: 9, text: 8 } }, items: { min: 4, max: 4 }, roles: ["points"] },
  { id: "rows-parallelogram", slide: 28, family: "parallelogram", side: "left", title: { id: 23, box: [6.3, 0.5, 6.3, 1.0], align: "l" }, photos: [19], region: { flow: "rows", box: [6.3, 1.8, 6.3, 5.05], proto: { head: 4, text: 2 } }, items: ROWS3, roles: ["points"] },
  { id: "rows-panes", slide: 29, family: "panes", side: "left", title: { id: 3, box: [7.0, 0.5, 5.6, 1.0], align: "l" }, photos: [11], region: { flow: "rows", box: [7.0, 1.8, 5.6, 5.05], proto: { head: 10, text: 9 } }, items: { min: 2, max: 3 }, roles: ["points"] },
  { id: "rows-drop", slide: 30, family: "drop", side: "right", title: { id: 3, box: [0.75, 0.45, 6.6, 0.9], align: "l" }, photos: [18], region: { flow: "rows", box: [0.75, 1.65, 5.75, 5.2], proto: { num: 5, head: 4, text: 2 }, gutter: 0.85 }, items: ROWS3, numbered: true, roles: ["points"] },
  { id: "rows-slashes", slide: 31, family: "slashes", side: "left", title: { id: 22, box: [7.0, 0.6, 5.6, 1.1], align: "l" }, photos: [28], region: { flow: "rows", box: [7.0, 1.95, 5.6, 4.9], proto: { text: 2 } }, items: { min: 2, max: 3 }, roles: ["points"] },
  { id: "rows-overlap", slide: 32, family: "overlap-cards", side: "left", title: { id: 41, box: [5.7, 0.5, 7.0, 0.95], align: "l" }, photos: [2], region: { flow: "rows", box: [3.1, 1.75, 9.6, 5.05], proto: { num: 3, head: 5, text: 4, card: 26 }, gutter: 1.5, pad: 0.22 }, items: { min: 2, max: 3 }, numbered: true, roles: ["points"] },
  { id: "rows-strips", slide: 33, family: "strips", side: "right", title: { id: 7, box: [0.75, 0.45, 11.6, 0.9], align: "l" }, photos: [2], region: { flow: "rows", box: [0.75, 1.6, 5.7, 5.25], proto: { head: 9, text: 3 } }, items: { min: 2, max: 3 }, roles: ["points"] },
  { id: "rows-half", slide: 35, family: "half", side: "right", title: { id: 17, box: [0.75, 0.45, 6.5, 0.95], align: "l" }, photos: [4], region: { flow: "rows", box: [0.75, 1.65, 6.4, 5.2], proto: { num: 14, head: 3, text: 2 }, gutter: 0.95 }, items: ROWS3, numbered: true, roles: ["points"] },
  { id: "rows-pills", slide: 37, family: "pills", side: "right", title: { id: 8, box: [0.75, 0.6, 6.2, 1.0], align: "l" }, photos: [43], region: { flow: "rows", box: [0.75, 1.9, 6.2, 4.95], proto: { text: 2 } }, items: ROWS3, drop: [4, 11], roles: ["points"] },
  { id: "rows-capsule", slide: 38, family: "capsule", side: "left", title: { id: 3, box: [0.75, 0.45, 11.8, 0.9], align: "l" }, photos: [10], region: { flow: "rows", box: [6.4, 1.65, 6.2, 5.2], proto: { num: 5, head: 4, text: 2 }, gutter: 0.95 }, items: ROWS3, numbered: true, roles: ["points"] },
  { id: "rows-blade", slide: 40, family: "blade", side: "right", title: { id: 7, box: [0.75, 0.45, 7.4, 0.9], align: "l" }, photos: [2], region: { flow: "rows", box: [0.75, 1.6, 6.1, 5.25], proto: { num: 15, head: 14, text: 6 }, gutter: 0.95 }, items: ROWS3, numbered: true, roles: ["points"] },
  { id: "rows-arc", slide: 41, family: "arc", side: "right", title: { id: 3, box: [0.75, 0.45, 7.6, 0.95], align: "l" }, photos: [36], region: { flow: "rows", box: [0.75, 1.6, 7.35, 5.25], proto: { head: 5, text: 4 } }, items: { min: 2, max: 4 }, roles: ["points"] },
  { id: "rows-mosaic", slide: 45, family: "mosaic", side: "right", title: { id: 3, box: [0.75, 0.6, 6.4, 1.0], align: "l" }, photos: [11], region: { flow: "rows", box: [0.75, 1.9, 6.3, 4.95], proto: { text: 7 } }, items: ROWS3, drop: [4, 9], roles: ["points"] },
  { id: "rows-semicircle", slide: 49, family: "semicircle", side: "right", title: { id: 6, box: [0.75, 0.4, 7.8, 0.95], align: "l" }, photos: [9], region: { flow: "rows", box: [0.75, 1.6, 7.2, 5.25], proto: { num: 24, head: 23, text: 22 }, gutter: 0.95 }, items: ROWS3, numbered: true, roles: ["points"] },
  { id: "grid-strip", slide: 53, family: "strip", side: "left", title: { id: 6, box: [4.75, 0.45, 8.0, 0.95], align: "l" }, photos: [18], region: { flow: "grid", box: [4.75, 1.65, 8.0, 5.2], proto: { head: 12, text: 4 }, align: "l" }, items: { min: 4, max: 6 }, drop: [13, 14, 15, 16], roles: ["points"] },
  { id: "rows-strip", slide: 63, family: "strip", side: "left", title: { id: 6, box: [4.75, 0.45, 8.0, 0.95], align: "l" }, photos: [18], region: { flow: "rows", box: [4.75, 1.65, 8.0, 5.2], proto: { head: 5, text: 3 } }, items: { min: 2, max: 4 }, drop: [24, 44], roles: ["points"] },
  { id: "rows-figures", slide: 59, family: "big-figures", side: "right", title: { id: 7, box: [0.75, 0.45, 11.6, 0.9], align: "l" }, photos: [91], region: { flow: "rows", box: [0.75, 1.6, 7.8, 5.25], proto: { num: 6, head: 4, text: 5 }, gutter: 1.5 }, items: { min: 3, max: 4 }, numbered: true, drop: [2], roles: ["points"] },

  // ── Points in columns under a wide photograph ───────────────────────
  { id: "cols-banner3", slide: 7, family: "title-banner", side: "top", title: { id: 6, box: [0.7, 0.75, 6.4, 2.9], align: "l", ink: "light", size: 36 }, photos: [28], region: { flow: "cols", box: [0.7, 4.05, 11.9, 2.8], proto: { head: 3, text: 8 } }, items: { min: 2, max: 3 }, drop: [66, 10, 39, 16, 18, 19], roles: ["points"] },
  { id: "cols-banner4", slide: 22, family: "title-banner", side: "top", title: { id: 6, box: [1.05, 1.2, 4.7, 2.6], align: "l", ink: "light", size: 34 }, photos: [24], region: { flow: "cols", box: [0.8, 4.2, 11.8, 2.65], proto: { head: 13, text: 11 } }, items: { min: 3, max: 4 }, move: { 24: [6.0, 1.1, 6.6, 2.8], 3: [0.8, 1.1, 5.2, 2.8] }, roles: ["points"] },
  { id: "cols-ribbon", slide: 36, family: "ribbon", side: "top", title: { id: 2, box: [7.8, 1.0, 4.6, 2.75], align: "l", size: 32 }, photos: [5], region: { flow: "cols", box: [0.8, 4.15, 11.7, 2.7], proto: { num: 3, head: 6, text: 4 }, gutter: 0.8 }, items: { min: 2, max: 3 }, numbered: true, roles: ["points"] },
  { id: "cols-wave", slide: 56, family: "wave", side: "top", title: { id: 4, box: [0.8, 1.2, 4.6, 2.2], align: "l", size: 36 }, photos: [22], region: { flow: "cols", box: [0.8, 3.95, 11.7, 2.9], proto: { text: 9 } }, items: { min: 3, max: 4 }, roles: ["points"] },
  { id: "cols-chevron", slide: 61, family: "chevron-top", side: "top", title: { id: 10, box: [0.8, 3.45, 11.7, 0.85], align: "l" }, photos: [22], region: { flow: "cols", box: [0.8, 4.4, 11.7, 2.45], proto: { text: 14 } }, items: { min: 2, max: 3 }, drop: [3, 4], roles: ["points"] },
  { id: "cols-floating", slide: 62, family: "floating-card", side: "top", title: { id: 29, box: [1.1, 3.0, 11.0, 0.9], align: "l" }, photos: [2], region: { flow: "cols", box: [1.1, 3.95, 11.1, 2.75], proto: { head: 8, text: 7 } }, items: { min: 2, max: 3 }, move: { 2: [0, 0, 13.333, 3.5], 15: [0.6, 2.9, 12.13, 4.0] }, source: [0.7, 6.98, 11, 0.36], roles: ["points"] },
  { id: "cols-corner", slide: 64, family: "corner", side: "top", title: { id: 3, box: [0.75, 0.6, 4.2, 2.7], align: "l", size: 34 }, photos: [5], region: { flow: "cols", box: [0.75, 4.2, 11.85, 2.65], proto: { head: 12, text: 6 } }, items: { min: 3, max: 3 }, drop: [36, 27, 18, 26], roles: ["points"] },
  { id: "pictures-three", slide: 52, family: "three-pictures", side: "top", title: { id: 4, box: [0.8, 0.4, 11.6, 0.95], align: "l" }, photos: [3, 2, 5], region: { flow: "cols", box: [0.2, 4.95, 12.3, 1.95], proto: { head: 7, text: 6 }, align: "ctr" }, items: { min: 3, max: 3 }, drop: [10, 14, 18], roles: ["pictures"] },
  { id: "pictures-four", slide: 57, family: "four-pictures", side: "top", title: { id: 7, box: [0.8, 0.4, 11.6, 0.95], align: "l" }, photos: [4, 2, 5, 3], region: { flow: "cols", box: [0.7, 3.85, 12.0, 3.0], proto: { head: 9, text: 8 } }, items: { min: 4, max: 4 }, drop: [6, 10, 16, 28], roles: ["pictures"] },

  // ── One idea, set large ─────────────────────────────────────────────
  { id: "say-circle", slide: 5, family: "big-circle", side: "right", title: { id: 11, box: [0.8, 0.55, 6.3, 1.0], align: "l" }, photos: [2], para: { head: 6, text: 3, box: [0.8, 1.95, 5.2, 4.8], size: { max: 26, min: 20 } }, roles: ["statement"] },
  { id: "say-shards", slide: 8, family: "shards", side: "left", title: { id: 8, box: [7.6, 0.9, 5.0, 1.3], align: "l" }, photos: [4], para: { text: 2, box: [7.6, 2.4, 5.0, 4.1], size: { max: 26, min: 20 } }, source: [8.35, 6.72, 4.1, 0.62], roles: ["statement"] },
  { id: "say-leaf", slide: 14, family: "leaf", side: "left", title: { id: 17, box: [0.75, 0.4, 11.6, 0.9], align: "l" }, photos: [43], para: { head: 12, text: 10, box: [5.3, 1.6, 7.2, 5.2], size: { max: 26, min: 20 } }, drop: [11], roles: ["statement"] },
  { id: "say-tiles", slide: 39, family: "tiles", side: "left", title: { id: 9, box: [7.2, 0.8, 5.4, 1.4], align: "l" }, photos: [10], para: { text: 3, box: [7.2, 2.4, 5.4, 4.3], size: { max: 26, min: 20 } }, roles: ["statement"] },
  { id: "say-disc", slide: 66, family: "disc", side: "right", title: { id: 2, box: [0.8, 0.5, 6.0, 1.1], align: "l" }, photos: [26], para: { head: 6, text: 5, box: [0.8, 1.9, 5.5, 4.9], size: { max: 26, min: 20 } }, roles: ["statement"] },
  { id: "say-summit", slide: 70, family: "summit", side: "full", title: { id: 4, box: [1.2, 0.8, 10.9, 2.2], align: "l", ink: "light", size: 42 }, photos: [6], para: { head: 9, text: 7, box: [1.2, 3.9, 10.9, 2.55], size: { max: 26, min: 20 }, ink: "light" }, source: [0.8, 6.8, 11, 0.36], roles: ["statement"] },

  // ── Diagrams, plots, tables, charts: shown whole ────────────────────
  { id: "figure-right", slide: 19, family: "figure-right", side: "right", title: { id: 17, box: [0.75, 0.45, 10.6, 0.9], align: "l" }, photos: [], frame: { pic: 25, box: [5.75, 1.75, 6.7, 4.85] }, region: { flow: "rows", box: [0.75, 1.75, 4.55, 5.1], proto: { head: 10, text: 11 } }, items: { min: 1, max: 4 }, move: { 24: [5.5, 1.5, 7.2, 5.35] }, drop: [21, 23, 8, 9], roles: ["figure"] },
  { id: "figure-left", slide: 17, family: "figure-left", side: "left", title: { id: 6, box: [0.75, 0.4, 11.6, 0.9], align: "l" }, photos: [], frame: { pic: 29, box: [0.95, 1.8, 6.5, 4.8] }, region: { flow: "rows", box: [8.0, 1.6, 4.7, 5.25], proto: { head: 17, text: 16 } }, items: { min: 1, max: 4 }, drop: [3, 12, 11, 18, 19, 22, 23], roles: ["figure"] },
  { id: "wide", slide: 50, family: "wide", side: "none", title: { id: 2, box: [0.75, 0.4, 11.4, 0.95], align: "l" }, photos: [], roles: ["wide"] },
  { id: "table", slide: 58, family: "table", side: "none", title: { id: 7, box: [0.75, 0.4, 11.4, 0.95], align: "l" }, photos: [], table: { id: 10, box: [0.75, 1.6, 11.8, 3.2] }, region: { flow: "cols", box: [0.75, 5.0, 11.8, 1.85], proto: { text: 6 } }, items: { min: 1, max: 3 }, drop: [8, 11, 16, 19], roles: ["table"] },
  { id: "chart", slide: 69, family: "chart", side: "right", title: { id: 10, box: [0.75, 0.4, 11.4, 0.95], align: "l" }, photos: [], chart: { id: 6, box: [6.2, 1.6, 6.5, 5.1] }, region: { flow: "rows", box: [0.75, 1.65, 5.1, 5.2], proto: { text: 2 } }, items: { min: 1, max: 4 }, drop: [3, 5, 7], roles: ["chart"] },
];

export const GENERAL_SLIDES: readonly number[] = [...new Set(LAYOUTS.map((l) => l.slide))].sort((a, b) => a - b);

export const GENERAL: DeckTemplate = {
  key: "general",
  name: "EduCraft General",
  file: "general.pptx",
  index: Object.fromEntries(GENERAL_SLIDES.map((s, i) => [s, i + 1])),
  layouts: LAYOUTS,
};
