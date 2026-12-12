/**
 * What a secondary-data study can actually get data for, told to the model that
 * writes Chapter 3 (12 Dec 2026). EC-00002 and EC-00063 both chose variables
 * nobody publishes, and were only found out after Chapter 3 was approved. Pure.
 */

import { DERIVED, FIRM_ITEMS } from "./firm-measures";
import { indicatorsForDomains } from "./indicator-catalogue";
import { routeDepartment } from "./domain-map";

const list = (xs: string[]) => xs.join("; ");

export function obtainableDataNote(department: string | null | undefined): string {
  const national = indicatorsForDomains(routeDepartment(department).domains).map((i) => i.name);
  const firm = [...FIRM_ITEMS.filter((i) => i.kind !== "text").map((i) => i.label), ...Object.values(DERIVED).map((d) => d.label)];
  return [
    "The data of this study is collected after this chapter, so every variable must be one that can be obtained. Choose the measures (proxies) of the approved title's and objectives' concepts from the two kinds below. Never change a concept the title or an objective names; change only how it is measured.",
    ...(national.length
      ? [`1. One country over time (Nigeria, annual). These series are ready: ${list(national)}. Any other annual series in the World Bank's World Development Indicators can also be used. State the unit of each (for example % of GDP, annual growth, ₦ billion).`]
      : []),
    `${national.length ? "2" : "1"}. Companies listed on the Nigerian Exchange over several years, from their audited annual reports. These can be read: ${list(firm)}. Ratios, logarithms, changes and averages of them can be worked out. Share prices, market capitalisation and Tobin's Q cannot.`,
    "For a company study, name the sampled companies if the project gives them; otherwise state the population (for example deposit money banks listed on the Nigerian Exchange), the number sampled (10 to 15) and that selection depends on complete annual reports for the period. Start the period in 2013 or later and end it at least two years before this year, because earlier reports are rarely on file.",
    "In the model specification, define every variable with its symbol, its exact measure (the formula, for a ratio) and its source, state the period by its first and last year, and name the estimation technique. If a concept the title names can only be measured by something not listed here, use that measure and say plainly that its data will be supplied separately.",
  ].join("\n\n");
}
