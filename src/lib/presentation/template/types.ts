/**
 * The slot map of a prepared template: for each slide of the file, where its
 * title goes, which shapes are photographs, and the region its points are set
 * in. The template's own shapes are named by their id, so the design is always
 * the template's; HQ only fills, repeats and spaces what is there.
 *
 * Pure, browser-safe.
 */

/** x, y, width, height in inches. */
export type Rect = readonly [number, number, number, number];
export type Side = "left" | "right" | "top" | "full" | "none";

/** One point as the template draws it; the rest are copies of it. */
export interface ItemProto {
  /** The circle, square or big figure holding "01". */
  num?: number;
  head?: number;
  text?: number;
  /** A panel behind the point, stretched to its height. */
  card?: number;
  /** A small label shape that carries the heading (a filled tab). */
  tab?: number;
}

export interface Region {
  flow: "rows" | "cols" | "grid";
  box: Rect;
  proto: ItemProto;
  /** Room the number takes at the left of a row, in inches. */
  gutter?: number;
  /** Text inside a card keeps this far from its edges. */
  pad?: number;
  align?: "l" | "ctr";
  /** "light" when the text sits on a dark panel of the template. */
  ink?: "light";
}

export interface TemplateLayout {
  id: string;
  /** Slide number in the ORIGINAL file (the prepared file keeps a map). */
  slide: number;
  /** Looks that read as the same slide share a family, so they are never close together. */
  family: string;
  side: Side;
  title?: { id: number; box?: Rect; align?: "l" | "ctr"; size?: number; ink?: "light" };
  /** Shapes a photograph fills (cropped to the template's own shape). */
  photos: number[];
  /** Frames a diagram, plot or screenshot is shown in whole. */
  frame?: { pic: number; box: Rect };
  region?: Region;
  /** How many points it holds well. */
  items?: { min: number; max: number };
  /** One paragraph set large instead of points. */
  para?: { head?: number; text: number; box: Rect; size: { max: number; min: number }; ink?: "light" };
  numbered?: boolean;
  /** Template shapes left out (decorations that mean nothing, extra points). */
  drop?: number[];
  move?: Record<number, Rect>;
  chart?: { id: number; box: Rect };
  table?: { id: number; box: Rect };
  /** Where the references line goes, when not under the region. */
  source?: Rect;
  roles: LayoutRole[];
}

export type LayoutRole = "cover" | "contents" | "points" | "statement" | "figure" | "chart" | "table" | "wide" | "closing" | "pictures" | "stats";

export interface DeckTemplate {
  key: string;
  name: string;
  /** Under assets/deck-templates. */
  file: string;
  /** Original slide number → slide number in the prepared file. */
  index: Readonly<Record<number, number>>;
  layouts: readonly TemplateLayout[];
}
