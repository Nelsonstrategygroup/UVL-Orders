// The check-off sheet as an Excel file (Lucas, 12/22/26; SPEC 31), in the same
// layout as the page: stores across the top under their pallet, each case's
// weight below, totals at the bottom. Weights are real numbers, shown with a
// tick box in front ("☐ 22.55"), so they still add up in Excel. No product,
// box ID, lot or price. Its own small writer: lib/xlsx.ts makes plain tables,
// and this one needs merged headings, borders and shading.

import JSZip from "jszip";
import { fileSafe, invWords, type CheckOffDoc } from "./calc/shippingDocs";
import type { ShipContext } from "./db/shippingDocs";
import { CHECK_OFF_HELP, checkOffFacts, checkOffTitle, groupWords, totalWords } from "./pdf/checkOff";
import { colName, xml } from "./xlsx";

export const checkOffExcelName = (inv: string | null, doc: CheckOffDoc) => `${fileSafe(`${invWords(inv)} - ${doc.chain} check-off sheet - ${doc.shipDate}`)}.xlsx`;

type Look = {
  fill?: string;
  bold?: boolean;
  size?: number;
  white?: boolean;
  align?: "center" | "right" | "left";
  /** Number format: a weight with its tick box, or a weight. */
  num?: "tick" | "lb";
  /** Grid lines around the cell; "heavy" has a thick left edge, where a pallet starts. */
  border?: "thin" | "heavy";
  /** A line under the cell, to write on. */
  blank?: boolean;
};

const TINT = "FFECF1E4";
const EMPTY = "FFE3E3E3";
const TOTAL = "FFE0DECF";
const GREEN = "FF3B5E27";
const NUM = { tick: 164, lb: 165 } as const;
const XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`;
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/** Collects the looks used, and writes styles.xml for them. */
class Styles {
  private looks: string[] = [JSON.stringify({})];
  id(look: Look): number {
    const k = JSON.stringify(look);
    const at = this.looks.indexOf(k);
    return at >= 0 ? at : this.looks.push(k) - 1;
  }
  xml(): string {
    const all = this.looks.map((k) => JSON.parse(k) as Look);
    const font = (l: Look) => `<font>${l.bold ? "<b/>" : ""}<sz val="${l.size ?? 11}"/>${l.white ? '<color rgb="FFFFFFFF"/>' : ""}<name val="Calibri"/></font>`;
    const fill = (l: Look) => (l.fill ? `<fill><patternFill patternType="solid"><fgColor rgb="${l.fill}"/><bgColor indexed="64"/></patternFill></fill>` : `<fill><patternFill patternType="none"/></fill>`);
    const side = (n: string, s?: string) => (s ? `<${n} style="${s}"><color rgb="FF000000"/></${n}>` : `<${n}/>`);
    const border = (l: Look) => {
      const s = l.border ? "thin" : undefined;
      return `<border>${side("left", l.border === "heavy" ? "medium" : s)}${side("right", s)}${side("top", s)}${side("bottom", s ?? (l.blank ? "thin" : undefined))}<diagonal/></border>`;
    };
    const xf = (l: Look, i: number) =>
      `<xf numFmtId="${l.num ? NUM[l.num] : 0}" fontId="${i}" fillId="${i + 2}" borderId="${i}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="${l.align ?? "left"}" vertical="center"${l.border ? ' wrapText="1"' : ""}/></xf>`;
    const n = all.length;
    return (
      `${XML}<styleSheet xmlns="${MAIN}">` +
      `<numFmts count="2"><numFmt numFmtId="${NUM.tick}" formatCode="&quot;☐ &quot;#,##0.00"/><numFmt numFmtId="${NUM.lb}" formatCode="#,##0.00"/></numFmts>` +
      `<fonts count="${n}">${all.map(font).join("")}</fonts>` +
      // Excel keeps the first two fills for itself.
      `<fills count="${n + 2}"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${all.map(fill).join("")}</fills>` +
      `<borders count="${n}">${all.map(border).join("")}</borders>` +
      `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
      `<cellXfs count="${n}">${all.map(xf).join("")}</cellXfs>` +
      `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`
    );
  }
}

export async function checkOffXlsx(doc: CheckOffDoc, ctx: Pick<ShipContext, "inv" | "company" | "contacts">): Promise<Uint8Array> {
  const styles = new Styles();
  const merges: string[] = [];
  const rows: string[] = [];
  const cols = doc.groups.flatMap((g) => g.columns.map((c, i) => ({ ...c, border: i === 0 ? ("heavy" as const) : ("thin" as const) })));
  const count = Math.max(0, ...cols.map((c) => c.weights.length));
  type C = { v?: string | number; look: Look } | null;
  const add = (cells: C[], height = 18) => {
    const n = rows.length + 1;
    const body = cells
      .map((c, i) => {
        if (!c) return "";
        const at = `r="${colName(i)}${n}" s="${styles.id(c.look)}"`;
        if (c.v == null || c.v === "") return `<c ${at}/>`;
        return typeof c.v === "number" ? `<c ${at}><v>${c.v}</v></c>` : `<c ${at} t="inlineStr"><is><t xml:space="preserve">${xml(c.v)}</t></is></c>`;
      })
      .join("");
    rows.push(`<row r="${n}" ht="${height}" customHeight="1">${body}</row>`);
    return n;
  };
  const tint = (j: number) => (j % 2 === 0 ? { fill: TINT } : {});
  const side = (v: string | number, look: Look = {}): C => ({ v, look: { bold: true, align: "center", border: "thin", ...look } });

  add([{ v: checkOffTitle(doc, ctx.inv), look: { bold: true, size: 16 } }], 24);
  add([{ v: checkOffFacts(doc, ctx.company), look: {} }]);
  add([{ v: CHECK_OFF_HELP, look: { bold: true } }]);

  // Pallet bands, merged over their stores. A narrow one gets more lines.
  const bands: C[] = [side("Case")];
  let at = 1;
  let lines = 2;
  for (const g of doc.groups) {
    const w = groupWords(g, doc);
    const narrow = g.columns.length < 4;
    const text = [w.name, ...(narrow ? w.facts : [w.facts.join(" · ")]), ...(w.other ? [w.other] : [])].join("\n");
    lines = Math.max(lines, text.split("\n").length + (narrow ? 3 : 0));
    g.columns.forEach((_, i) => bands.push({ v: i ? "" : text, look: { fill: GREEN, bold: true, white: true, align: "center", border: i ? "thin" : "heavy" } }));
    if (g.columns.length > 1) merges.push(`${colName(at)}4:${colName(at + g.columns.length - 1)}4`);
    at += g.columns.length;
  }
  add(bands, lines * 15 + 4);
  add([side(""), ...cols.map((c, j): C => ({ v: c.storeNumber, look: { ...tint(j), bold: true, size: 14, align: "center", border: c.border } }))], 20);
  const headRow = add([side(""), ...cols.map((c, j): C => ({ v: c.store, look: { ...tint(j), align: "center", border: c.border } }))], 32);
  merges.push(`A4:A${headRow}`);

  for (let r = 0; r < count; r++)
    add([
      side(r + 1, { bold: (r + 1) % 5 === 0 }),
      ...cols.map((c, j): C => {
        if (r >= c.weights.length) return { look: { fill: EMPTY, border: c.border } };
        const lb = c.weights[r];
        return { v: lb ?? "☐ ______", look: { ...tint(j), num: "tick", align: "right", border: c.border } };
      }),
    ]);
  add([side("Boxes", { fill: TOTAL }), ...cols.map((c): C => ({ v: c.weights.length, look: { fill: TOTAL, bold: true, align: "center", border: c.border } }))]);
  add([side("lb", { fill: TOTAL }), ...cols.map((c): C => ({ v: c.lb, look: { fill: TOTAL, bold: true, num: "lb", align: "center", border: c.border } }))]);
  add([side("All here"), ...cols.map((c): C => ({ v: "☐", look: { align: "center", size: 14, border: c.border } }))], 20);

  add([]);
  add([{ v: totalWords(doc), look: { bold: true, size: 13 } }], 20);
  const blank = (label: string) => add([{ v: label, look: {} }, null, ...Array.from({ length: 5 }, (): C => ({ look: { blank: true } }))], 20);
  blank("Cases counted");
  blank("Missing / extra");
  blank("Notes");
  blank("Checked by");
  blank("Date / time");
  const contact = ctx.contacts.find((c) => c.phone);
  if (contact) add([{ v: `UVL contact: ${[contact.name, contact.phone].filter(Boolean).join(" ")}`, look: {} }]);
  else blank("UVL contact");

  const sheet =
    `${XML}<worksheet xmlns="${MAIN}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>` +
    `<sheetViews><sheetView workbookViewId="0"><pane xSplit="1" ySplit="${headRow}" topLeftCell="B${headRow + 1}" activePane="bottomRight" state="frozen"/></sheetView></sheetViews>` +
    `<cols><col min="1" max="1" width="9" customWidth="1"/>${cols.length ? `<col min="2" max="${cols.length + 1}" width="10.5" customWidth="1"/>` : ""}</cols>` +
    `<sheetData>${rows.join("")}</sheetData>` +
    `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join("")}</mergeCells>` +
    `<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/>` +
    `<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`;

  const zip = new JSZip();
  const type = "application/vnd.openxmlformats-officedocument.spreadsheetml";
  zip.file(
    "[Content_Types].xml",
    `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${type}.styles+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${type}.worksheet+xml"/></Types>`,
  );
  const rels = (list: [string, string][]) =>
    `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([t, to], i) => `<Relationship Id="rId${i + 1}" Type="${REL}/${t}" Target="${to}"/>`).join("")}</Relationships>`;
  zip.file("_rels/.rels", rels([["officeDocument", "xl/workbook.xml"]]));
  zip.file("xl/_rels/workbook.xml.rels", rels([["worksheet", "worksheets/sheet1.xml"], ["styles", "styles.xml"]]));
  zip.file(
    "xl/workbook.xml",
    `${XML}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets><sheet name="Check-off sheet" sheetId="1" r:id="rId1"/></sheets>` +
      `<definedNames><definedName name="_xlnm.Print_Titles" localSheetId="0">'Check-off sheet'!$A:$A,'Check-off sheet'!$1:$${headRow}</definedName></definedNames></workbook>`,
  );
  zip.file("xl/styles.xml", styles.xml());
  zip.file("xl/worksheets/sheet1.xml", sheet);
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}
