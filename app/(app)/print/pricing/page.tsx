import PricingScreen, { type PricingView } from "./PricingScreen";

export const metadata = { title: "Prices · Umpqua Valley Lamb" };

const VIEWS: PricingView[] = ["list", "changes", "customer"];

export default async function PricingPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; product?: string; customer?: string }>;
}) {
  const q = await searchParams;
  const view = VIEWS.find((v) => v === q.view) ?? "list";
  return <PricingScreen view={view} product={q.product ?? ""} customer={q.customer ?? ""} />;
}
