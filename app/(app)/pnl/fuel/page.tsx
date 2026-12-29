import { requireArea } from "@/lib/auth/current-user";
import FuelScreen from "./FuelScreen";

export const metadata = { title: "Truck fuel · Umpqua Valley Lamb" };

// Truck fuel: the P&L's estimate against the real charges (SPEC 33). Whoever sees the Weekly P&L.
export default async function FuelPage() {
  await requireArea("pnl");
  return <FuelScreen />;
}
