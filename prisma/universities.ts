import type { Region, UniversityType } from "@prisma/client";
import { STATE_REGION } from "../src/lib/universities";

/**
 * Every university HQ offers in its pickers. One list, read by the seed and by
 * `npm run universities:sync`. The short name is the key: never change one that is live.
 * Schools added from HQ when an application is approved are not here, and nothing removes them.
 */
export interface UniversitySeed {
  name: string;
  abbreviation: string;
  type: UniversityType;
  state: string;
  region: Region;
}

const row = (abbreviation: string, name: string, type: UniversityType, state: string): UniversitySeed => {
  const region = STATE_REGION[state];
  if (!region) throw new Error(`Unknown state for ${name}: ${state}`);
  return { name, abbreviation, type, state, region };
};

export const UNIVERSITIES: UniversitySeed[] = [
  row("UNIBEN", "University of Benin", "FEDERAL", "Edo"),
  row("EUI", "Edo University Iyamho", "STATE", "Edo"),
  row("BIU", "Benson Idahosa University", "PRIVATE", "Edo"),
  row("UNILAG", "University of Lagos", "FEDERAL", "Lagos"),
  row("UI", "University of Ibadan", "FEDERAL", "Oyo"),
  row("OAU", "Obafemi Awolowo University", "FEDERAL", "Osun"),
  row("ABUAD", "Afe Babalola University", "PRIVATE", "Ekiti"),
  row("UNN", "University of Nigeria, Nsukka", "FEDERAL", "Enugu"),
  row("UNIZIK", "Nnamdi Azikiwe University", "FEDERAL", "Anambra"),
  row("UNIPORT", "University of Port Harcourt", "FEDERAL", "Rivers"),
  row("DELSU", "Delta State University", "STATE", "Delta"),
  row("AAU", "Ambrose Alli University", "STATE", "Edo"),
  row("FUPRE", "Federal University of Petroleum Resources", "FEDERAL", "Delta"),
  row("ABU", "Ahmadu Bello University", "FEDERAL", "Kaduna"),
  row("UNILORIN", "University of Ilorin", "FEDERAL", "Kwara"),
  row("UNIJOS", "University of Jos", "FEDERAL", "Plateau"),
  row("BUK", "Bayero University Kano", "FEDERAL", "Kano"),
  row("UNIMAID", "University of Maiduguri", "FEDERAL", "Borno"),
  row("CU", "Covenant University", "PRIVATE", "Ogun"),
  row("BABCOCK", "Babcock University", "PRIVATE", "Ogun"),
  row("FUTA", "Federal University of Technology, Akure", "FEDERAL", "Ondo"),
  row("FUTO", "Federal University of Technology, Owerri", "FEDERAL", "Imo"),
  row("FULAFIA", "Federal University of Lafia", "FEDERAL", "Nasarawa"),
  // Already in HQ, added by hand before this file.
  row("IUO", "Igbinedion University, Okada", "PRIVATE", "Edo"),
  row("UNIDEL", "University of Delta, Agbor", "STATE", "Delta"),

  // The founder's "schools to cover" list (16 Dec 2026).
  row("NILE", "Nile University of Nigeria", "PRIVATE", "FCT"),
  row("WIGWE", "Wigwe University", "PRIVATE", "Rivers"),
  row("BAZE", "Baze University", "PRIVATE", "FCT"),
  row("LMU", "Landmark University", "PRIVATE", "Kwara"),
  row("AUN", "American University of Nigeria", "PRIVATE", "Adamawa"),
  row("RUN", "Redeemer's University", "PRIVATE", "Osun"),
  row("BOWEN", "Bowen University", "PRIVATE", "Osun"),
  row("BELLS", "Bells University of Technology", "PRIVATE", "Ogun"),
  row("LCU", "Lead City University", "PRIVATE", "Oyo"),
  row("WELLSPRING", "Wellspring University", "PRIVATE", "Edo"),
  row("LASU", "Lagos State University", "STATE", "Lagos"),
  row("UNIABUJA", "University of Abuja", "FEDERAL", "FCT"),
  row("CALEB", "Caleb University", "PRIVATE", "Lagos"),
  row("AUGUSTINE", "Augustine University", "PRIVATE", "Lagos"),
  row("RSU", "Rivers State University", "STATE", "Rivers"),
  row("JABU", "Joseph Ayo Babalola University", "PRIVATE", "Osun"),
  row("CRAWFORD", "Crawford University", "PRIVATE", "Ogun"),
  row("MTU", "Mountain Top University", "PRIVATE", "Ogun"),
  row("ADELEKE", "Adeleke University", "PRIVATE", "Osun"),
  row("ELIZADE", "Elizade University", "PRIVATE", "Ondo"),
  row("ACU", "Ajayi Crowther University", "PRIVATE", "Oyo"),
  row("HALLMARK", "Hallmark University", "PRIVATE", "Ogun"),
  row("ANCHOR", "Anchor University", "PRIVATE", "Lagos"),
  row("CHRISLAND", "Chrisland University", "PRIVATE", "Ogun"),
  row("ACHIEVERS", "Achievers University", "PRIVATE", "Ondo"),
  row("VERITAS", "Veritas University", "PRIVATE", "FCT"),
  row("BINGHAM", "Bingham University", "PRIVATE", "Nasarawa"),
  row("SUMMIT", "Summit University", "PRIVATE", "Kwara"),
  row("FOUNTAIN", "Fountain University", "PRIVATE", "Osun"),
  row("CHRISTOPHER", "Christopher University", "PRIVATE", "Ogun"),
  row("UNICAL", "University of Calabar", "FEDERAL", "Cross River"),
  row("UNIUYO", "University of Uyo", "FEDERAL", "Akwa Ibom"),
  row("NDU", "Niger Delta University", "STATE", "Bayelsa"),
  row("AKSU", "Akwa Ibom State University", "STATE", "Akwa Ibom"),
  row("EKSU", "Ekiti State University", "STATE", "Ekiti"),
  row("UNIOSUN", "Osun State University", "STATE", "Osun"),
  row("AAUA", "Adekunle Ajasin University", "STATE", "Ondo"),
  row("UDUS", "Usmanu Danfodiyo University", "FEDERAL", "Sokoto"),
  row("AUK", "Al-Qalam University", "PRIVATE", "Katsina"),
  row("KASU", "Kaduna State University", "STATE", "Kaduna"),
  row("BSU", "Benue State University", "STATE", "Benue"),
  row("FULOKOJA", "Federal University Lokoja", "FEDERAL", "Kogi"),
  row("NSUK", "Nasarawa State University", "STATE", "Nasarawa"),
  row("FUOTUOKE", "Federal University Otuoke", "FEDERAL", "Bayelsa"),
  row("MADONNA", "Madonna University", "PRIVATE", "Rivers"),
  row("PAUL", "Paul University", "PRIVATE", "Anambra"),
  row("GUU", "Gregory University, Uturu", "PRIVATE", "Abia"),
  row("EVANGEL", "Evangel University", "PRIVATE", "Ebonyi"),
  row("TANSIAN", "Tansian University", "PRIVATE", "Anambra"),
  row("CCU", "Coal City University", "PRIVATE", "Enugu"),
  row("CARITAS", "Caritas University", "PRIVATE", "Enugu"),
  row("RHEMA", "Rhema University", "PRIVATE", "Abia"),
  row("HEZEKIAH", "Hezekiah University", "PRIVATE", "Imo"),
  row("CLIFFORD", "Clifford University", "PRIVATE", "Abia"),
  row("AJU", "Arthur Jarvis University", "PRIVATE", "Cross River"),
  row("OBONG", "Obong University", "PRIVATE", "Akwa Ibom"),
  row("NOVENA", "Novena University", "PRIVATE", "Delta"),
  row("WDU", "Western Delta University", "PRIVATE", "Delta"),
  row("OUI", "Oduduwa University", "PRIVATE", "Osun"),
  row("PCU", "Precious Cornerstone University", "PRIVATE", "Oyo"),
  row("KDU", "KolaDaisi University", "PRIVATE", "Oyo"),
  row("DOMINION", "Dominion University", "PRIVATE", "Oyo"),
  row("SALEM", "Salem University", "PRIVATE", "Kogi"),
  row("KWARARAFA", "Kwararafa University", "PRIVATE", "Taraba"),
  row("SUN", "Skyline University Nigeria", "PRIVATE", "Kano"),
  row("BAU", "Baba Ahmed University", "PRIVATE", "Kano"),
  row("ABSU", "Abia State University", "STATE", "Abia"),
  row("IMSU", "Imo State University", "STATE", "Imo"),
  // Samuel Adegboyega University until it was renamed; the founder's list had both names.
  row("GVU", "Glorious Vision University", "PRIVATE", "Edo"),
  row("MUDIAME", "Mudiame University", "PRIVATE", "Edo"),
  row("LIGHTHOUSE", "Light House University", "PRIVATE", "Edo"),
  row("TIU", "Tonnie Iredia University", "PRIVATE", "Edo"),
  row("PAU", "Pan-Atlantic University", "PRIVATE", "Lagos"),
  row("JOSTUM", "Joseph Sarwuan Tarka University", "FEDERAL", "Benue"),
  row("LASUSTECH", "Lagos State University of Science and Technology", "STATE", "Lagos"),
];
