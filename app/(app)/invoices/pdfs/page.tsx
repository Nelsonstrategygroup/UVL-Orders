import { Suspense } from "react";
import InvoicePdfsScreen from "./InvoicePdfsScreen";

export const metadata = { title: "Invoice PDFs · Umpqua Valley Lamb" };

// Office > Invoices > Invoice PDFs (Lucas, 12/8/26): the week's invoices as
// PDF files to save and email. A chain that pays for its stores (PCC) is one
// file with a summary page; everyone else their own.
export default function InvoicePdfsPage() {
  return (
    <Suspense fallback={<div className="empty">Loading...</div>}>
      <InvoicePdfsScreen />
    </Suspense>
  );
}
