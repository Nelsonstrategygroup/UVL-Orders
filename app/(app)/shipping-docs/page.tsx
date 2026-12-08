import { Suspense } from "react";
import ShippingDocsScreen from "./ShippingDocsScreen";

export const metadata = { title: "Shipping documents · Umpqua Valley Lamb" };

// Office > Shipping documents (12/8/26 prompt, stage C): each company's and
// location's documents for the week, to print or save as a PDF. Whoever sees
// Reports or Invoices (the page guard checks; the PDFs check again).
export default function ShippingDocsPage() {
  return (
    <Suspense fallback={<div className="empty">Loading...</div>}>
      <ShippingDocsScreen />
    </Suspense>
  );
}
