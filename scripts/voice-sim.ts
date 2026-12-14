// Voice order tools, end to end, as the agent would call them (12/5/26 test 10):
// verify_pin -> find_customer -> check_order -> save_draft_order -> get_order
// (which shows the waiting draft). Talks to a running app over HTTP.
//
//   npm run voice:sim -- --base https://<preview-url> --pin <pin> --caller <10 digits> [--store "TEST Voice Store"] [--week next] [--save]
//
// Needs VOICE_TOOL_SECRET in the environment (read from .env.local when
// present; never printed). For a protected Preview, also
// VERCEL_AUTOMATION_BYPASS_SECRET (sent as x-vercel-protection-bypass).
// Only touches a customer whose name starts with
// "TEST": it stops before anything else. Without --save it checks the order
// but saves nothing. A saved draft never counts toward anything until it's
// approved; reject it on Orders > Voice orders afterwards.

const args = process.argv.slice(2);
const opt = (name: string, fallback?: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--") ? args[i + 1] : fallback;
};
const base = (opt("base", "http://localhost:3000") ?? "").replace(/\/$/, "");
const pin = opt("pin");
const callerNumber = opt("caller");
const store = opt("store", "TEST Voice Store")!;
const save = args.includes("--save");
const week = opt("week", "next")!;
const secret = process.env.VOICE_TOOL_SECRET?.trim();
// A protected Preview: Vercel lets the call through with this header (Protection Bypass for Automation).
const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET?.trim();

function stop(msg: string): never {
  console.error(msg);
  process.exit(1);
}
if (!secret) stop("Set VOICE_TOOL_SECRET first (it's read from .env.local when there is one).");
if (!pin || !callerNumber) stop("Usage: --pin <pin> --caller <10-digit number> [--base <url>] [--store <TEST name>] [--save]");
if (!/^test\b/i.test(store)) stop(`--store must be a TEST customer, not "${store}".`);

const conversationId = `sim_${Date.now()}`;

async function call(tool: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const res = await fetch(`${base}/api/voice/${tool}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-voice-tool-secret": secret!,
      "x-conversation-id": conversationId,
      ...(bypass ? { "x-vercel-protection-bypass": bypass } : {}),
    },
    body: JSON.stringify(body),
  });
  const out = (await res.json().catch(() => ({ ok: false, message: `Not JSON (HTTP ${res.status})` }))) as Record<string, unknown>;
  console.log(`\n> ${tool} (HTTP ${res.status})`);
  console.log(JSON.stringify(out, null, 2));
  return out;
}

async function main() {
  console.log(`Voice sim against ${base}, call ${conversationId}`);
  const v = await call("verify_pin", { pin, caller_number: callerNumber });
  if (v.ok !== true) stop("PIN not accepted. Stopping.");

  const f = await call("find_customer", { query: store });
  const matches = (f.matches ?? []) as { location_id: string; name: string }[];
  const hit = matches.find((m) => /^test\b/i.test(m.name));
  if (!hit) stop(`No TEST customer matched "${store}". Stopping before touching anything else.`);
  if (matches.length > 1) console.log(`(Using ${hit.name}.)`);

  const lines = [
    { product: "cap-on racks", quantity: 6 },
    { product: "front shanks", quantity: 12, unit: "packs" },
    { product: "Le Trim", quantity: 20, unit: "pounds" },
  ];
  const c = await call("check_order", { location_id: hit.location_id, week, lines });
  if (c.can_save !== true) stop("check_order found problems. Stopping.");

  if (!save) {
    console.log("\nChecked only. Add --save to save it as a draft for review.");
    return;
  }
  const refused = await call("save_draft_order", { location_id: hit.location_id, week, lines, confirmed: false });
  if (refused.ok !== false) stop("save_draft_order saved without confirmed: true. That's wrong.");
  const s = await call("save_draft_order", { location_id: hit.location_id, week, lines, confirmed: true });
  if (s.ok !== true) stop("Draft not saved.");
  await call("get_order", { location_id: hit.location_id, week });
  console.log("\nDone. The draft is on Orders > Voice orders. Reject it there when you've looked.");
}

main().catch((e) => stop(e instanceof Error ? e.message : String(e)));
