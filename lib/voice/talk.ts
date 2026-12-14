// Who gets the Talk button (the staff voice agent inside the app), and the
// pure helpers the button uses. Browser-safe: no server imports.

import type { Role } from "@/lib/auth/roles";

/**
 * Roles that see Talk. Packing is left out until Lucas decides (OPEN, 12/5
 * prompt section 4); add it here to turn it on. Every role here must also be
 * able to Ask (lib/ai/readers.ts ASK_ROLES), or the agent can't answer.
 */
export const TALK_ROLES: readonly Role[] = ["admin", "billing"];

export function canTalk(role: Role): boolean {
  return TALK_ROLES.includes(role);
}

/** A voice session ends by itself after this long with nothing said by either side. */
export const TALK_SILENCE_MS = 5 * 60 * 1000;

/** The first word of a display name, for the agent's greeting ("Kathy Smith" -> "Kathy"). */
export function firstName(displayName: string): string {
  return displayName.trim().split(/\s+/)[0] ?? "";
}

/** Plain words for a microphone that can't be used. */
export function micProblem(err: unknown): string {
  const name = err && typeof err === "object" && "name" in err ? String((err as { name: unknown }).name) : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "The microphone is blocked. Allow it for this site in your browser settings, then tap Talk again.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return "No microphone was found. Plug one in or use a phone, then tap Talk again.";
  }
  if (name === "NotReadableError") {
    return "Another app is using the microphone. Close it, then tap Talk again.";
  }
  return "The microphone couldn't start. Tap Talk to try again.";
}
