/** A student's Word file with the usual faults, for the formatting checks, and a way to change one the way a slip in Word would. */
import JSZip from "jszip";

// ─── A student's file ────────────────────────────────────────────────────────

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
export const run = (t: string, rPr = "") => `<w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/>${rPr}<w:sz w:val="22"/></w:rPr><w:t xml:space="preserve">${esc(t)}</w:t></w:r>`;
export const p = (t: string, pPr = "", rPr = "") => `<w:p><w:pPr>${pPr}</w:pPr>${run(t, rPr)}</w:p>`;
export const bold = (t: string, centre = false) => p(t, centre ? '<w:jc w:val="center"/>' : "", "<w:b/>");
export const blank = "<w:p/>";
export const breakPage = '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
export const picture = `<w:p><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="1800000" cy="900000"/><wp:docPr id="1" name="Picture 1"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="1" name="p.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdPic"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1800000" cy="900000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
export const cell = (t: string, shade = "") => `<w:tc><w:tcPr><w:tcW w:w="3000" w:type="dxa"/>${shade}</w:tcPr>${p(t)}</w:tc>`;
export const table = `<w:tbl><w:tblPr><w:tblW w:w="9000" w:type="dxa"/><w:tblBorders><w:top w:val="single" w:sz="4"/><w:left w:val="single" w:sz="4"/><w:bottom w:val="single" w:sz="4"/><w:right w:val="single" w:sz="4"/><w:insideH w:val="single" w:sz="4"/><w:insideV w:val="single" w:sz="4"/></w:tblBorders></w:tblPr><w:tblGrid><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/><w:gridCol w:w="3000"/></w:tblGrid><w:tr>${["Crop", "Yield", "Loss"].map((t) => cell(t, '<w:shd w:val="clear" w:fill="FFFF00"/>')).join("")}</w:tr><w:tr>${["Maize", "2.1", "0.4"].map((t) => cell(t)).join("")}</w:tr><w:tr>${["Yam", "9.7", "1.2"].map((t) => cell(t)).join("")}</w:tr></w:tbl>`;

const S1 = "The Federal Ministry of Agriculture reported that maize losses rose in Edo State between 2018 and 2022, and farmers in Iyamho stored most of their harvest at home.";
const S2 = "Storage losses were measured by Okafor et al. (2021), who weighed sacks at harvest and again after six months in forty farm households.";
export const STUDENT = [
  bold("POSTHARVEST LOSS OF MAIZE IN IYAMHO", true),
  blank,
  bold("BY", true),
  bold("ADA OBI", true),
  breakPage,
  bold("DEDICATION", true),
  p("This work is dedicated to my parents."),
  breakPage,
  bold("TABLE OF CONTENTS", true),
  p("CHAPTER ONE ........................ 1"),
  p("1.1 Background to the study ........ 1"),
  p("REFERENCES ......................... 9"),
  breakPage,
  bold("CHAPTER ONE", true),
  bold("INTRODUCTION", true),
  blank,
  bold("1.1 Background to the study"),
  p(S1, '<w:ind w:firstLine="720"/><w:spacing w:before="120" w:after="200" w:line="276" w:lineRule="auto"/>'),
  blank,
  bold("1.2 Statement of the problem"),
  p(S2),
  bold("1.2.1 The Zuri Retail Survey"),
  p("The traders at Zuri Retail weighed grain weekly – this gave a steady record of loss, as Table 2.1 and Figure 2.1 show."),
  breakPage,
  bold("CHAPTER TWO", true),
  bold("LITERATURE REVIEW", true),
  bold("2.1 Storage methods"),
  p("Hermetic bags cut insect damage by more than half (Adeyemi, 2019), while open cribs lost a third of the grain in one rainy season."),
  table,
  p("Table 2.1 Yield and loss by crop"),
  p("The yield of yam was higher than that of maize in both seasons of the trial."),
  picture,
  p("Figure 2.1: A household crib in Iyamho (Author, 2026)"),
  p("The crib in Figure 2.1 stands on raised posts that keep rats away from the grain."),
  breakPage,
  bold("REFERENCES", true),
  p("Okafor, C., Musa, B., & Bello, T. (2021). Weighing postharvest loss on smallholder farms. Journal of Stored Products, 14(2), 11-24."),
  p("Adeyemi, F. (2019). Hermetic storage of maize in southern Nigeria. Crop Science Review, 8(1), 3-19."),
  '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1000" w:right="1800" w:bottom="1000" w:left="1800" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>',
].join("");

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

export async function student(body = STUDENT): Promise<Buffer> {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>');
  zip.file("_rels/.rels", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  zip.file("word/_rels/document.xml.rels", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rIdPic" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/p.png"/></Relationships>');
  zip.file("word/styles.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ${W}><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>`);
  zip.file("word/document.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>${body}</w:body></w:document>`);
  zip.file("word/media/p.png", PNG);
  return zip.generateAsync({ type: "nodebuffer" });
}

/** The finished file with its main part changed the way a slip in Word would change it. */
export async function altered(bytes: Buffer, change: (xml: string) => string, part = "word/document.xml"): Promise<Buffer> {
  const zip = await JSZip.loadAsync(bytes);
  const xml = await zip.file(part)!.async("string");
  const next = change(xml);
  if (next === xml) throw new Error("the mutation changed nothing");
  zip.file(part, next);
  return zip.generateAsync({ type: "nodebuffer" });
}
