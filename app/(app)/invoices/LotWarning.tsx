// "No standard lot for this week" (12/15/26), with the other checks at the
// top of Print all, Invoice PDFs and Shipping documents: no box this week
// has a lot yet, so draft invoices print no lot in the header. Finalized
// invoices print the lot they kept. Only a note: printing isn't stopped.

export function needsLotWarning(standardLot: string, sheets: { status: string; lotMode: string }[]): boolean {
  return !standardLot.trim() && sheets.some((s) => s.status === "draft" && s.lotMode !== "none");
}

export default function LotWarning({ show }: { show: boolean }) {
  if (!show) return null;
  return (
    <p className="note warn mt-2" role="alert">
      <b>No standard lot for this week.</b> No box has a lot yet, so these invoices print no lot in the header. An admin can type one on
      the Invoices page.
    </p>
  );
}
