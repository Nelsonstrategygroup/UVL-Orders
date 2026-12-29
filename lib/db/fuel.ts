// Fuel charges and what the comparison reads (SPEC 33). Charges: anyone with
// Change on Truck fuel (the "trucks" area). They're never part of the Weekly
// P&L. Receipts go in the private truck-files bucket; one photo of a
// statement can belong to several charges, so deleting a charge leaves it.

import type { SupabaseClient } from "@supabase/supabase-js";
import { type FuelCharge, type FuelVehicle } from "../calc/fuel";
import type { WeekPnl } from "../calc/pnl";
import { fromSnapshot } from "../calc/pnlSnapshot";
import { loadPnlSetup, type PnlSetup } from "./pnl";
import { withSource } from "./source";

const SRC = "fuel charges";
const BUCKET = "truck-files";
const COLS =
  "id, charge_date, date_approximate, amount, vehicle, station, gallons, card, note, receipt_bucket, receipt_path, receipt_name, created_by_name, created_at";

function plain(e: { message: string; code?: string } | null): string | null {
  if (!e) return null;
  if (e.code === "42501") return "You can't change this.";
  if (e.code === "23514" && /card/.test(e.message)) return "Type only the last 4 digits of the card.";
  if (e.code === "23514" && /charge_date/.test(e.message)) return "Check the charge date.";
  return e.message;
}

export async function loadFuelCharges(db: SupabaseClient): Promise<FuelCharge[]> {
  const out: FuelCharge[] = [];
  for (let at = 0; ; at += 1000) {
    const { data, error } = await db
      .from("fuel_charges")
      .select(COLS)
      .order("charge_date", { ascending: false })
      .order("created_at", { ascending: false })
      .order("id")
      .range(at, at + 999);
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as FuelCharge[]));
    if ((data ?? []).length < 1000) return out;
  }
}

export type ChargeInput = {
  date: string;
  amount: string;
  vehicle: FuelVehicle;
  station: string;
  gallons: string | null;
  card: string;
  note: string;
};

const row = (c: ChargeInput) => ({
  charge_date: c.date,
  date_approximate: false,
  amount: c.amount,
  vehicle: c.vehicle,
  station: c.station.trim(),
  gallons: c.gallons,
  card: c.card.trim(),
  note: c.note.trim(),
});

export type Receipt = { blob: Blob; name: string };

async function upload(db: SupabaseClient, r: Receipt): Promise<{ path: string } | { error: string }> {
  const ext = { "application/pdf": "pdf", "image/png": "png", "image/webp": "webp" }[r.blob.type] ?? "jpg";
  const path = `fuel/${crypto.randomUUID()}.${ext}`;
  const { error } = await db.storage.from(BUCKET).upload(path, r.blob, { contentType: r.blob.type || "image/jpeg", upsert: false });
  if (!error) return { path };
  if (/mime|type/i.test(error.message)) return { error: "Attach a photo or a PDF." };
  if (/size|large/i.test(error.message)) return { error: "That file is too big (10 MB at most)." };
  return { error: error.message };
}

/** Add several charges at once, all or none. The receipt or statement goes on every one. */
export async function addFuelCharges(db: SupabaseClient, charges: ChargeInput[], receipt: Receipt | null): Promise<string | null> {
  const up = receipt ? await upload(db, receipt) : null;
  if (up && "error" in up) return up.error;
  const file = up ? { receipt_bucket: BUCKET, receipt_path: up.path, receipt_name: receipt!.name } : {};
  const { error } = await withSource(db.from("fuel_charges").insert(charges.map((c) => ({ ...row(c), ...file }))), SRC);
  if (error && up) await db.storage.from(BUCKET).remove([up.path]);
  return plain(error);
}

export async function saveFuelCharge(db: SupabaseClient, id: string, c: ChargeInput, receipt: Receipt | null): Promise<string | null> {
  const up = receipt ? await upload(db, receipt) : null;
  if (up && "error" in up) return up.error;
  const file = up ? { receipt_bucket: BUCKET, receipt_path: up.path, receipt_name: receipt!.name } : {};
  const { error } = await withSource(db.from("fuel_charges").update({ ...row(c), ...file }).eq("id", id).select("id").single(), SRC);
  if (error && up) await db.storage.from(BUCKET).remove([up.path]);
  return plain(error);
}

/** Delete one, with a copy kept first. Gives back the copy's id, for Undo. */
export async function deleteFuelCharge(db: SupabaseClient, id: string): Promise<{ id: string | null; error: string | null }> {
  const { data, error } = await db.rpc("delete_fuel_charge", { p_id: id });
  return { id: (data as string | null) ?? null, error: plain(error) };
}

export async function restoreFuelCharge(db: SupabaseClient, id: string): Promise<string | null> {
  const { error } = await db.rpc("restore_fuel_charge", { p_id: id });
  return plain(error);
}

export type FuelData = { charges: FuelCharge[]; setup: PnlSetup; noProcessing: Set<string>; closed: Map<string, bigint>; start: string | null };

/** Everything the comparison needs. A closed week keeps the estimate it was closed with. */
export async function loadFuelData(db: SupabaseClient): Promise<FuelData> {
  const [charges, setup, off, closed, settings] = await Promise.all([
    loadFuelCharges(db),
    loadPnlSetup(db),
    db.from("weeks").select("id").eq("no_processing", true),
    db.from("pnl_closed_weeks").select("week_id, snapshot"),
    db.from("fuel_settings").select("start_date").maybeSingle(),
  ]);
  const err = off.error ?? closed.error ?? settings.error;
  if (err) throw new Error(err.message);
  const fuelIds = new Set(setup.categories.filter((c) => c.truck_part === "fuel").map((c) => c.id));
  return {
    charges,
    setup,
    noProcessing: new Set((off.data ?? []).map((w) => w.id as string)),
    closed: new Map(
      (closed.data ?? []).map((w) => {
        const p = fromSnapshot<{ p?: WeekPnl }>(w.snapshot).p;
        return [w.week_id as string, p?.categories.find((l) => fuelIds.has(l.categoryId))?.calc ?? BigInt(0)];
      }),
    ),
    start: (settings.data as { start_date: string | null } | null)?.start_date ?? null,
  };
}

/** The date the comparison starts (null: worked out). Admins. */
export async function saveFuelStart(db: SupabaseClient, date: string | null): Promise<string | null> {
  const { data, error } = await withSource(db.from("fuel_settings").update({ start_date: date }).eq("id", true).select("id"), SRC);
  if (error?.code === "23514") return "The estimate starts 10/8/26, so pick that day or later.";
  return error ? plain(error) : data?.length ? null : "Only an admin can change this.";
}

