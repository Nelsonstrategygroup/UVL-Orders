// The "What's missing" PDF (Lucas, 12/28/26; SPEC 23): the page's open items
// with blanks for the accountant to fill in, black and white, Letter.

import { checkedNow, openSections, weeksText, type Blank, type CheckedRow, type Item, type Missing } from "../calc/whatsMissing";
import { longDate, niceDate } from "../dates";
import { PdfWriter, type Column, type PageText, type Row } from "./layout";

const TITLE = "What's missing from the ten-week trend";
const HEAD: Record<Blank, string> = { bill: "Actual bill, and its date", amount: "Actual", price: "Price to use", zero: "Really $0? If not, how much?", answer: "Answer" };
const FILL: Record<Blank, string[]> = {
  bill: ["$ __________  Date ________"],
  amount: ["$ __________________"],
  price: ["$ __________________"],
  zero: ["Yes ___  No ___  $ ________"],
  answer: ["_____________________"],
};

export async function whatsMissingPdf(m: Missing, checked: CheckedRow[], today: string): Promise<{ bytes: Uint8Array; pages: PageText[] }> {
  const p = await PdfWriter.create(TITLE);
  p.startDoc(TITLE);
  p.addPage();
  p.text(TITLE, p.left, p.y, { size: 17, bold: true });
  p.y += 24;
  p.write(`For the accountant. Umpqua Valley Lamb${m.span ? `, ${m.span}` : ""}. From the orders app, ${longDate(today)}, ${today.slice(0, 4)}.`, { size: 9.5, gap: 4 });
  const sections = openSections(m, checked);
  if (sections.length)
    p.write("Please fill in the blanks from bills and receipts. The app can only show gaps it can see, so please also look for bills that were never entered at all. Invoices not finalized are left out of this list on purpose.", { size: 9.5, gap: 8 });
  else p.write("Nothing is missing that the app can see. Please still look for bills that were never entered at all.", { size: 9.5, gap: 8 });

  const heading = (s: string) => {
    p.need(80);
    p.y += 4;
    p.text(s, p.left, p.y, { size: 12, bold: true });
    p.y += 17;
  };
  if (m.glance.length) {
    heading("At a glance");
    p.table(
      [{ label: "INV#", width: 0.16 }, { label: "Kill date", width: 0.2 }, { label: "Lambs", width: 0.12, align: "right" }, { label: "Mohawk cost", width: 0.22, align: "right" }, { label: "Fuel", width: 0.3, align: "right" }],
      m.glance.map((g): Row => ({ cells: [g.inv, g.kill, String(g.lambs), g.mohawk, g.fuel] })),
      { size: 9 },
    );
    p.y += 6;
  }
  sections.forEach((s, i) => {
    heading(`${i + 1}. ${s.title}`);
    if (s.intro) p.write(s.intro, { size: 9, gap: 5 });
    const byWeek = s.items.some((x) => weeksText(x));
    const cols: Column[] = [
      ...(byWeek ? [{ label: "INV#", width: 0.14 }] : []),
      { label: "What", width: byWeek ? 0.31 : 0.33 },
      { label: "In the app now", width: byWeek ? 0.28 : 0.4 },
      { label: HEAD[s.blank], width: 0.27, align: "right" as const },
    ];
    // Questions say it all in "What".
    const noNow = s.items.every((x) => !x.now);
    if (noNow) {
      cols[cols.length - 3].width += cols[cols.length - 2].width;
      cols.splice(cols.length - 2, 1);
    }
    const cells = (x: Item) => [...(byWeek ? [weeksText(x) || "Every week"] : []), x.what, ...(noNow ? [] : [x.now]), FILL[s.blank]];
    p.table(cols, s.items.map((x): Row => ({ cells: cells(x) })), { size: 9 });
    p.y += 6;
  });
  const done = checkedNow(m, checked);
  if (done.length) {
    heading("Already checked");
    p.table(
      [{ label: "What", width: 0.7 }, { label: "Checked by", width: 0.3 }],
      done.map((c): Row => ({ cells: [c.label, `${c.checked_by_name}, ${niceDate(new Date(c.checked_at).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" }))}`] })),
      { size: 9 },
    );
  }
  p.need(40);
  p.y += 12;
  p.write("Checked by: ______________________________     Date: ________________", { size: 10 });
  const bytes = await p.save();
  return { bytes, pages: p.pages };
}
