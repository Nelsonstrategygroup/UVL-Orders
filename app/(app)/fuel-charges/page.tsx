import { requireArea } from "@/lib/auth/current-user";
import FuelChargesScreen from "./FuelChargesScreen";

export const metadata = { title: "Fuel charges · Umpqua Valley Lamb" };

// Fuel charges on the credit cards (Lucas, 12/29/26; SPEC 33).
export default async function FuelChargesPage() {
  await requireArea("trucks");
  return <FuelChargesScreen />;
}
