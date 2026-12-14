"use client";

import { useActionState, useCallback, useEffect, useState, useTransition } from "react";
import Sheet from "@/components/Sheet";
import { useToast } from "@/components/Toast";
import {
  AREA_INFO,
  AREAS,
  effectivePerms,
  LEVEL_LABEL,
  maxLevel,
  ROLE_INFO,
  ROLES,
  type Area,
  type Level,
  type Role,
  type RoleDefaults,
} from "@/lib/auth/roles";
import { blockedReason, byName } from "@/lib/auth/userRules";
import { formatDateTime } from "@/lib/format";
import { showPhone } from "@/lib/voice/phone";
import {
  addUser,
  deleteUser,
  renameUser,
  resetUserPermissions,
  setRoleDefault,
  setUserPermission,
  setUserActive,
  setUserEmail,
  setUserPassword,
  setUserRole,
  removeUserPin,
  setUserMobile,
  setUserPin,
  unlockCallerNumber,
  type ActionResult,
} from "./actions";

export type UserRow = {
  id: string;
  name: string;
  email: string;
  role: Role;
  active: boolean;
  lastLoginAt: string | null;
  /** Their own access settings, where they differ from their role. */
  overrides: Partial<Record<Area, Level>>;
  /** When their staff phone PIN was set, or null for no PIN. Never the PIN. */
  pinSetAt: string | null;
  /** Their mobile number (10 digits), or null. */
  mobile: string | null;
};

/** One staff phone PIN try, for the list under the people. */
export type PinTry = { id: number; at: string; callerNumber: string | null; result: "ok" | "wrong" | "locked"; who: string };

// Sections that open and close. Role sections start open; "Turned off"
// starts closed. What someone opens or closes is remembered on this device.
type SectionKey = Role | "off";
const DEFAULT_OPEN: Record<SectionKey, boolean> = { admin: true, office: true, packing: true, viewer: true, billing: true, off: false };
const STORE = "uvl.users.sections";

function useSections() {
  const [open, setOpen] = useState(DEFAULT_OPEN);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE) ?? "{}") as Partial<Record<SectionKey, boolean>>;
      // eslint-disable-next-line react-hooks/set-state-in-effect -- read once after the page loads
      setOpen((o) => ({ ...o, ...saved }));
    } catch {
      // No storage on this device: use the defaults.
    }
  }, []);
  const set = (k: SectionKey, v: boolean) =>
    setOpen((o) => {
      const next = { ...o, [k]: v };
      try {
        localStorage.setItem(STORE, JSON.stringify(next));
      } catch {
        // Not saved; fine.
      }
      return next;
    });
  return [open, set] as const;
}

export default function UsersScreen({
  users,
  myId,
  defaults,
  pinTries,
  locked,
}: {
  users: UserRow[];
  myId: string;
  defaults: RoleDefaults;
  pinTries: PinTry[];
  locked: { number: string; until: string }[];
}) {
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [open, setOpen] = useSections();
  const closeAdd = useCallback(() => setAdding(false), []);
  const closeEdit = useCallback(() => setEditingId(null), []);
  const editing = users.find((u) => u.id === editingId) ?? null;

  const sections: { key: SectionKey; title: string; list: UserRow[] }[] = [
    ...ROLES.map((r) => ({ key: r as SectionKey, title: ROLE_INFO[r].label, list: byName(users.filter((u) => u.active && u.role === r)) })),
    { key: "off", title: "Turned off", list: byName(users.filter((u) => !u.active)) },
  ];

  return (
    <>
      <button type="button" className="bigbtn mt-0! mb-4" onClick={() => setAdding(true)}>
        Add a person
      </button>

      {users.length === 0 && <p className="panel empty">No one yet.</p>}
      {sections
        .filter((sec) => sec.key !== "off" || sec.list.length > 0)
        .map((sec) => (
          <details
            key={sec.key}
            className="mb-3"
            open={open[sec.key]}
            onToggle={(e) => {
              const now = (e.currentTarget as HTMLDetailsElement).open;
              if (now !== open[sec.key]) setOpen(sec.key, now);
            }}
          >
            <summary className="flex min-h-[44px] cursor-pointer items-center gap-2 text-[1.1rem] font-semibold">
              {sec.title} ({sec.list.length})
            </summary>
            {sec.key === "off" && <p className="small muted mt-0 mb-2">Tap someone to turn their login back on.</p>}
            <div className="grid gap-1.5">
              {sec.list.map((u) => (
                <UserLine key={u.id} user={u} isMe={u.id === myId} onOpen={() => setEditingId(u.id)} />
              ))}
              {sec.list.length === 0 && <p className="small muted my-1">No one.</p>}
            </div>
          </details>
        ))}

      <RoleDefaultsEditor defaults={defaults} />
      <PinTries tries={pinTries} locked={locked} />

      {adding && (
        <Sheet title="Add a person" onClose={closeAdd}>
          <AddUserForm onDone={closeAdd} />
        </Sheet>
      )}
      {editing && (
        <Sheet title={editing.name || editing.email} onClose={closeEdit}>
          <EditUser user={editing} users={users} myId={myId} defaults={defaults} onDone={closeEdit} />
        </Sheet>
      )}
    </>
  );
}

/** One person: name, then email and last login. The whole row opens Change. */
function UserLine({ user: u, isMe, onOpen }: { user: UserRow; isMe: boolean; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Change ${u.name || u.email}`}
      className={`flex min-h-[44px] w-full min-w-0 items-center justify-between gap-3 rounded-[10px] border border-line px-3 py-2 text-left ${u.active ? "bg-paper" : "bg-field"}`}
    >
      <span className="min-w-0">
        <span className="block truncate font-semibold">
          {u.name || u.email}
          {isMe && <span className="muted font-normal"> (you)</span>}
          {u.role !== "admin" && Object.keys(u.overrides).length > 0 && (
            <span className="tag extra ml-1 font-normal">custom access</span>
          )}
        </span>
        <span className="block truncate text-[.85rem] text-ink-soft">
          {u.email} · {u.lastLoginAt ? `Last logged in ${formatDateTime(u.lastLoginAt)}` : "Has not logged in yet"}
        </span>
      </span>
      <span aria-hidden="true" className="shrink-0 text-xl text-forest">
        ›
      </span>
    </button>
  );
}

function PasswordInput({
  id,
  name,
  value,
  onChange,
}: {
  id: string;
  name?: string;
  value?: string;
  onChange?: (v: string) => void;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="flex gap-2">
      <input
        id={id}
        name={name}
        type={show ? "text" : "password"}
        className="field big"
        autoComplete="new-password"
        value={value}
        onChange={onChange ? (e) => onChange(e.target.value) : undefined}
      />
      <button
        type="button"
        className="btn ghost min-w-[5.5rem] shrink-0"
        onClick={() => setShow((s) => !s)}
        aria-pressed={show}
        aria-label={show ? "Hide password" : "Show password"}
      >
        {show ? "Hide" : "Show"}
      </button>
    </div>
  );
}

function RoleChoice({ value, onChange, disabled }: { value: Role | null; onChange: (r: Role) => void; disabled?: boolean }) {
  return (
    <div className="grid gap-2" role="group" aria-label="What they do">
      {ROLES.map((r) => (
        <button
          key={r}
          type="button"
          className="bigchoice"
          aria-pressed={value === r}
          onClick={() => onChange(r)}
          disabled={disabled}
        >
          <b>{ROLE_INFO[r].label}</b>
          {ROLE_INFO[r].sub}
        </button>
      ))}
    </div>
  );
}

function Result({ result }: { result: ActionResult | null }) {
  if (!result) return null;
  return (
    <p className={result.ok ? "note mt-3" : "note bad mt-3"} role={result.ok ? "status" : "alert"}>
      {result.message}
    </p>
  );
}

function AddUserForm({ onDone }: { onDone: () => void }) {
  const [result, action, pending] = useActionState(addUser, null);
  const [role, setRole] = useState<Role | null>(null);

  if (result?.ok) {
    return (
      <div>
        <Result result={result} />
        <p className="muted">Give them their email and password in person or by phone.</p>
        <button type="button" className="bigbtn" onClick={onDone}>
          Done
        </button>
      </div>
    );
  }

  return (
    <form action={action}>
      <label className="lbl big" htmlFor="add-name">
        Name
      </label>
      <input id="add-name" name="name" className="field big" autoComplete="off" autoFocus />

      <label className="lbl big" htmlFor="add-email">
        Email
      </label>
      <input
        id="add-email"
        name="email"
        type="email"
        className="field big"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
      />

      <label className="lbl big" htmlFor="add-password">
        Password
      </label>
      <PasswordInput id="add-password" name="password" />
      <p className="muted small mt-1">At least 8 characters.</p>

      <p className="lbl big">What do they do?</p>
      <RoleChoice value={role} onChange={setRole} />
      <input type="hidden" name="role" value={role ?? ""} />

      <Result result={result} />
      <button type="submit" className="bigbtn mt-4!" disabled={pending}>
        {pending ? "Adding..." : "Add this person"}
      </button>
    </form>
  );
}

function EditUser({
  user,
  users,
  myId,
  defaults,
  onDone,
}: {
  user: UserRow;
  users: UserRow[];
  myId: string;
  defaults: RoleDefaults;
  onDone: () => void;
}) {
  const toast = useToast();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);
  const [name, setName] = useState(user.name);
  const [email, setEmail] = useState(user.email);
  const [password, setPassword] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const isMe = user.id === myId;
  const neverIn = !user.lastLoginAt;

  // The same rules the server checks.
  const turnOffBlock = blockedReason("turnOff", user, users, myId);
  const deleteBlock = blockedReason("delete", user, users, myId);
  const roleBlock = (r: Role) => blockedReason("changeRole", user, users, myId, r);
  const anyRoleBlock = ROLES.filter((r) => r !== user.role).map(roleBlock).find(Boolean) ?? null;

  const run = (fn: () => Promise<ActionResult>, after?: () => void) =>
    start(async () => {
      const r = await fn();
      setResult(r);
      if (r.ok) after?.();
    });

  return (
    <div>
      {!neverIn && <p className="muted mt-0">{user.email}</p>}

      <section className="border-t border-line py-3">
        <label className="lbl big mt-0!" htmlFor="edit-name">
          Name
        </label>
        <div className="flex gap-2">
          <input id="edit-name" className="field big" value={name} onChange={(e) => setName(e.target.value)} />
          <button
            type="button"
            className="btn shrink-0"
            disabled={pending || name.trim() === user.name}
            onClick={() => run(() => renameUser(user.id, name))}
          >
            Save
          </button>
        </div>
      </section>

      {neverIn && (
        <section className="border-t border-line py-3">
          <label className="lbl big mt-0!" htmlFor="edit-email">
            Email
          </label>
          <div className="flex gap-2">
            <input
              id="edit-email"
              type="email"
              className="field big"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <button
              type="button"
              className="btn shrink-0"
              disabled={pending || email.trim().toLowerCase() === user.email}
              onClick={() => run(() => setUserEmail(user.id, email))}
            >
              Save
            </button>
          </div>
          <p className="small muted mt-1 mb-0">They haven&apos;t logged in yet, so you can fix a typo here.</p>
        </section>
      )}

      <section className="border-t border-line py-3">
        <p className="lbl big mt-0!">What do they do?</p>
        {isMe ? (
          <p className="muted">
            You are {ROLE_INFO[user.role].label.toLowerCase()}. Another admin can change your role.
          </p>
        ) : (
          <>
            <RoleChoice
              value={user.role}
              disabled={pending}
              onChange={(r) => {
                if (r === user.role) return;
                const why = roleBlock(r);
                if (why) setResult({ ok: false, message: why });
                else run(() => setUserRole(user.id, r));
              }}
            />
            {anyRoleBlock && <p className="small muted mt-2 mb-0">{anyRoleBlock}</p>}
          </>
        )}
      </section>

      <AccessGrid user={user} defaults={defaults} pending={pending} run={run} />

      <section className="border-t border-line py-3">
        <label className="lbl big mt-0!" htmlFor="edit-password">
          Set a new password
        </label>
        <PasswordInput id="edit-password" value={password} onChange={setPassword} />
        <button
          type="button"
          className="btn mt-2"
          disabled={pending || password.length === 0}
          onClick={() => run(() => setUserPassword(user.id, password), () => setPassword(""))}
        >
          Save new password
        </button>
      </section>

      <PhonePin user={user} pending={pending} run={run} />

      {!isMe && (
        <section className="border-t border-line py-3">
          {!user.active ? (
            <>
              <p className="muted mt-0">This login is turned off.</p>
              <button type="button" className="btn" disabled={pending} onClick={() => run(() => setUserActive(user.id, true))}>
                Turn it back on
              </button>
            </>
          ) : turnOffBlock ? (
            <p className="muted my-0">{turnOffBlock}</p>
          ) : (
            <>
              <p className="muted mt-0">Turning off a login logs them out and stops them logging in. You can turn it back on.</p>
              <button
                type="button"
                className="btn danger"
                disabled={pending}
                onClick={() => run(() => setUserActive(user.id, false))}
              >
                Turn off this login
              </button>
            </>
          )}
        </section>
      )}

      {!isMe && neverIn && !deleteBlock && (
        <section className="border-t border-line py-3">
          {confirmDelete ? (
            <>
              <p className="mt-0">
                Delete <b>{user.name || user.email}</b>? Their login is removed for good. You can add them again later.
              </p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn ghost" onClick={() => setConfirmDelete(false)}>
                  Keep it
                </button>
                <button
                  type="button"
                  className="btn danger"
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      const r = await deleteUser(user.id);
                      if (!r.ok) {
                        setResult(r);
                        setConfirmDelete(false);
                        return;
                      }
                      toast(r.message);
                      onDone();
                    })
                  }
                >
                  {pending ? "Deleting..." : "Delete"}
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="muted mt-0">They have never logged in, so this login can be deleted.</p>
              <button type="button" className="btn danger" onClick={() => setConfirmDelete(true)}>
                Delete this login
              </button>
            </>
          )}
        </section>
      )}

      <Result result={result} />
      <div className="mt-3 flex justify-end">
        <button type="button" className="btn ghost" onClick={onDone}>
          Done
        </button>
      </div>
    </div>
  );
}

/**
 * What one person can see and change, area by area. Each starts at their
 * role's default; changing one makes it their own setting ("custom").
 */
function AccessGrid({
  user,
  defaults,
  pending,
  run,
}: {
  user: UserRow;
  defaults: RoleDefaults;
  pending: boolean;
  run: (fn: () => Promise<ActionResult>) => void;
}) {
  if (user.role === "admin")
    return (
      <section className="border-t border-line py-3">
        <p className="lbl big mt-0!">What they can see and change</p>
        <p className="muted my-0">Admins can see and change everything.</p>
      </section>
    );
  const role = user.role as keyof RoleDefaults;
  const eff = effectivePerms(user.role, defaults, user.overrides);
  const custom = Object.keys(user.overrides).length > 0;
  return (
    <section className="border-t border-line py-3">
      <p className="lbl big mt-0!">What they can see and change</p>
      <p className="small muted mt-0">
        Starts from what {ROLE_INFO[user.role].label} can do. Change any area just for {user.name || "this person"}; those
        are marked &quot;their own&quot;.
      </p>
      <table className="simple">
        <tbody>
          {AREAS.map((a) => {
            const own = user.overrides[a] !== undefined;
            const def = defaults[role][a];
            return (
              <tr key={a} className={own ? "bg-field" : ""}>
                <td>
                  <b>{AREA_INFO[a].label}</b>
                  <br />
                  <span className="small muted">
                    {own ? `Their own. ${ROLE_INFO[user.role].label} default: ${LEVEL_LABEL[def]}` : AREA_INFO[a].sub}
                  </span>
                </td>
                <td className="text-right">
                  <select
                    className="field w-auto!"
                    aria-label={`${AREA_INFO[a].label} for ${user.name || user.email}`}
                    value={eff[a]}
                    disabled={pending}
                    onChange={(e) => {
                      const v = Number(e.target.value) as Level;
                      // Matching the role's default means "no setting of their own".
                      run(() => setUserPermission(user.id, a, v === def ? null : v));
                    }}
                  >
                    {([0, 1, 2] as Level[])
                      .filter((l) => l <= maxLevel(a))
                      .map((l) => (
                        <option key={l} value={l}>
                          {LEVEL_LABEL[l]}
                        </option>
                      ))}
                  </select>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {custom && (
        <button type="button" className="btn ghost mt-2" disabled={pending} onClick={() => run(() => resetUserPermissions(user.id))}>
          Reset to {ROLE_INFO[user.role].label} defaults
        </button>
      )}
    </section>
  );
}

/** What each role can do by default. Changing one changes it for everyone with that role. */
/** Staff phone line: PIN set or not (never shown), set or reset it, and an optional mobile number. */
function PhonePin({
  user,
  pending,
  run,
}: {
  user: UserRow;
  pending: boolean;
  run: (fn: () => Promise<ActionResult>, after?: () => void) => void;
}) {
  const [pin, setPin] = useState("");
  const [mobile, setMobile] = useState(showPhone(user.mobile));
  if (user.role === "packing") {
    return (
      <section className="border-t border-line py-3">
        <p className="lbl big mt-0!">Staff phone PIN</p>
        <p className="muted my-0">Packing logins can&apos;t use the staff phone line.</p>
      </section>
    );
  }
  return (
    <section className="border-t border-line py-3">
      <p className="lbl big mt-0!">Staff phone PIN</p>
      <p className="muted mt-0">
        {user.pinSetAt ? `PIN set ${formatDateTime(user.pinSetAt)}.` : "No PIN. They can't use the staff phone line yet."}
      </p>
      <label className="lbl" htmlFor="edit-pin">
        {user.pinSetAt ? "New PIN (4 to 6 digits)" : "PIN (4 to 6 digits)"}
      </label>
      <div className="flex gap-2">
        <input
          id="edit-pin"
          className="field big"
          inputMode="numeric"
          autoComplete="off"
          maxLength={6}
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
        />
        <button
          type="button"
          className="btn shrink-0"
          disabled={pending || pin.length < 4}
          onClick={() => run(() => setUserPin(user.id, pin), () => setPin(""))}
        >
          Save PIN
        </button>
      </div>
      <p className="small muted mt-1">No two people can share a PIN. Easy ones like 1234 or 0000 aren&apos;t allowed.</p>
      {user.pinSetAt && (
        <button type="button" className="btn ghost mt-1" disabled={pending} onClick={() => run(() => removeUserPin(user.id))}>
          Remove PIN
        </button>
      )}
      <label className="lbl" htmlFor="edit-mobile">
        Mobile number (optional)
      </label>
      <div className="flex gap-2">
        <input
          id="edit-mobile"
          type="tel"
          className="field big"
          autoComplete="off"
          value={mobile}
          onChange={(e) => setMobile(e.target.value)}
        />
        <button
          type="button"
          className="btn shrink-0"
          disabled={pending || mobile.replace(/\D/g, "") === (user.mobile ?? "")}
          onClick={() => run(() => setUserMobile(user.id, mobile))}
        >
          Save
        </button>
      </div>
      <p className="small muted mt-1 mb-0">With a number here, their PIN only works when they call from that phone.</p>
    </section>
  );
}

const TRY_LABEL: Record<PinTry["result"], string> = { ok: "Passed", wrong: "Wrong PIN", locked: "Refused (locked)" };

/** The staff phone line's PIN tries (last 7 days) and locked numbers, with Unlock. */
function PinTries({ tries, locked }: { tries: PinTry[]; locked: { number: string; until: string }[] }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);
  return (
    <details className="mt-3">
      <summary className="flex min-h-[44px] cursor-pointer items-center text-[1.1rem] font-semibold">
        Staff phone PIN tries{locked.length > 0 ? ` (${locked.length} locked)` : ""}
      </summary>
      <p className="small muted mt-0">
        Three wrong tries ends the call. Five wrong tries from one phone in 15 minutes locks that phone for 15 minutes.
      </p>
      {locked.map((l) => (
        <div key={l.number} className="panel mb-2 flex items-center gap-2">
          <span className="flex-1">
            <strong>{showPhone(l.number)}</strong> is locked until {formatDateTime(l.until)}.
          </span>
          <button
            type="button"
            className="btn shrink-0"
            disabled={pending}
            onClick={() => start(async () => setResult(await unlockCallerNumber(l.number)))}
          >
            Unlock
          </button>
        </div>
      ))}
      <Result result={result} />
      {tries.length === 0 ? (
        <p className="small muted">No tries in the last 7 days.</p>
      ) : (
        <ul className="m-0 grid list-none gap-1 p-0">
          {tries.map((t) => (
            <li key={t.id} className="small">
              {formatDateTime(t.at)} · {t.callerNumber ? showPhone(t.callerNumber) : "No caller number"} · {TRY_LABEL[t.result]}
              {t.who ? ` · ${t.who}` : ""}
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}

function RoleDefaultsEditor({ defaults }: { defaults: RoleDefaults }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);
  const roles = ["office", "packing", "viewer", "billing"] as const;
  return (
    <details className="mt-6">
      <summary className="flex min-h-[44px] cursor-pointer items-center text-[1.1rem] font-semibold">
        What each role can do by default
      </summary>
      <p className="small muted mt-0">
        Changing a default changes it for everyone with that role, except where someone has their own setting. Admins can
        always do everything. Owner setup (P&amp;L Setup, producers, owners, users, export all data) is for admins only.
      </p>
      <div className="overflow-x-auto">
        <table className="simple">
          <thead>
            <tr>
              <th>Area</th>
              {roles.map((r) => (
                <th key={r}>{ROLE_INFO[r].label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {AREAS.map((a) => (
              <tr key={a}>
                <td>{AREA_INFO[a].label}</td>
                {roles.map((r) => (
                  <td key={r}>
                    <select
                      className="field w-auto!"
                      aria-label={`${ROLE_INFO[r].label}: ${AREA_INFO[a].label}`}
                      value={defaults[r][a]}
                      disabled={pending}
                      onChange={(e) =>
                        start(async () => setResult(await setRoleDefault(r, a, Number(e.target.value))))
                      }
                    >
                      {([0, 1, 2] as Level[])
                        .filter((l) => l <= maxLevel(a))
                        .map((l) => (
                          <option key={l} value={l}>
                            {LEVEL_LABEL[l]}
                          </option>
                        ))}
                    </select>
                  </td>
                ))}
              </tr>
            ))}
            <tr>
              <td>Owner setup</td>
              <td colSpan={roles.length} className="small muted">
                Admins only: P&amp;L Setup, producers, owners, users, export all data
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <Result result={result} />
    </details>
  );
}
