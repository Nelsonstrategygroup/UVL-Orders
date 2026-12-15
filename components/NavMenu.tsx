"use client";

// The top bar's tabs on wide screens. With a mouse or trackpad (12/15/26,
// Lucas): each tab with more than one page gets a small arrow and a menu
// that opens on hover, listing its pages and sub-categories (lib/auth/roles.ts
// menuFor), so staff can go straight to any of them. Touch screens and phones
// keep the plain tabs. The menu only lists what the person can open; the
// pages still check for themselves.

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { currentMenuItem, menuFor, type NavItem } from "@/lib/auth/roles";

const OPEN_MS = 150;
const CLOSE_MS = 300;
const HOVER_QUERY = "(hover: hover) and (pointer: fine)";

/** A mouse or trackpad (not a touch screen). False on the server and until the page runs. */
function useMouse(): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const m = window.matchMedia(HOVER_QUERY);
      m.addEventListener("change", onChange);
      return () => m.removeEventListener("change", onChange);
    },
    () => window.matchMedia(HOVER_QUERY).matches,
    () => false,
  );
}

/** The plain tabs, as before (also shown until the page knows there's a mouse). */
export function PlainTabs({ nav, tab }: { nav: NavItem[]; tab: string | null }) {
  return (
    <>
      {nav.map((n) => (
        <Link key={n.key} href={n.href} aria-current={n.key === tab ? "page" : undefined}>
          {n.label}
        </Link>
      ))}
    </>
  );
}

export default function NavMenu({ nav, tab }: { nav: NavItem[]; tab: string | null }) {
  const mouse = useMouse();
  const pathname = usePathname();
  const pageTab = useSearchParams().get("tab");
  const where = `${pathname}?${pageTab ?? ""}`;
  // The open menu belongs to the page it was opened on, so moving to another page closes it.
  const [opened, setOpened] = useState<{ key: string; where: string; focus: "first" | "last" | null } | null>(null);
  const open = opened && opened.where === where ? opened.key : null;
  const timer = useRef<number | null>(null);
  const wrap = useRef<HTMLDivElement>(null);

  const clear = () => {
    if (timer.current != null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  const show = (key: string, focus: "first" | "last" | null = null) => {
    clear();
    setOpened({ key, where, focus });
  };
  const hide = () => {
    clear();
    setOpened(null);
  };
  useEffect(() => clear, []);

  // Esc or a click anywhere else closes it.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) hide();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") hide();
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
    // hide only clears the timer and the state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!mouse) return <PlainTabs nav={nav} tab={tab} />;

  return (
    <div ref={wrap} className="contents">
      {nav.map((n) => {
        const items = menuFor(n);
        const current = n.key === tab;
        if (!items.length)
          return (
            <Link key={n.key} href={n.href} aria-current={current ? "page" : undefined}>
              {n.label}
            </Link>
          );
        const isOpen = open === n.key;
        const menuId = `navmenu-${n.key}`;
        const triggerId = `navbtn-${n.key}`;
        return (
          <div
            key={n.key}
            className={current ? "navitem cur" : "navitem"}
            onMouseEnter={() => {
              clear();
              // Already looking through the menus: switch at once. Otherwise wait a moment, so passing over the bar doesn't flash them open.
              if (open) show(n.key);
              else timer.current = window.setTimeout(() => show(n.key), OPEN_MS);
            }}
            onMouseLeave={() => {
              clear();
              timer.current = window.setTimeout(hide, CLOSE_MS);
            }}
          >
            <Link
              href={n.href}
              aria-current={current ? "page" : undefined}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  show(n.key, "first");
                } else if (e.key === "Escape" && isOpen) hide();
              }}
            >
              {n.label}
            </Link>
            <button
              id={triggerId}
              type="button"
              className="navcaret"
              aria-haspopup="menu"
              aria-expanded={isOpen}
              aria-controls={isOpen ? menuId : undefined}
              aria-label={`${n.label} pages`}
              onClick={() => (isOpen ? hide() : show(n.key, "first"))}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  show(n.key, e.key === "ArrowDown" ? "first" : "last");
                } else if (e.key === "Escape" && isOpen) hide();
              }}
            >
              <span aria-hidden="true">&#9662;</span>
            </button>
            {isOpen && (
              <Menu
                id={menuId}
                label={n.label}
                items={items}
                current={currentMenuItem(items, pathname, pageTab)}
                focus={opened?.focus ?? null}
                onClose={(refocus) => {
                  hide();
                  if (refocus) document.getElementById(triggerId)?.focus();
                }}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}

function Menu({
  id,
  label,
  items,
  current,
  focus,
  onClose,
}: {
  id: string;
  label: string;
  items: { href: string; label: string }[];
  current: string | null;
  focus: "first" | "last" | null;
  onClose: (refocus: boolean) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [right, setRight] = useState(false);

  // Keep it on screen: if it would run past the right edge, line it up with the tab's right side instead.
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (r && r.right > document.documentElement.clientWidth - 8) setRight(true);
  }, []);

  // Opened from the keyboard: start on the first (or last) item.
  useEffect(() => {
    if (!focus) return;
    const links = ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]');
    links?.[focus === "first" ? 0 : links.length - 1]?.focus();
  }, [focus]);

  const move = (e: React.KeyboardEvent) => {
    const links = [...(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const i = links.indexOf(document.activeElement as HTMLElement);
    const go = (j: number) => {
      e.preventDefault();
      links[(j + links.length) % links.length]?.focus();
    };
    if (e.key === "ArrowDown") go(i + 1);
    else if (e.key === "ArrowUp") go(i - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(links.length - 1);
    else if (e.key === "Escape") {
      e.preventDefault();
      onClose(true);
    } else if (e.key === "Tab") onClose(false);
  };

  return (
    <div ref={ref} id={id} role="menu" aria-label={label} className={right ? "navmenu right" : "navmenu"} onKeyDown={move}>
      {items.map((it) => (
        <Link key={it.href} href={it.href} role="menuitem" tabIndex={-1} aria-current={it.href === current ? "page" : undefined} onClick={() => onClose(false)}>
          {it.label}
        </Link>
      ))}
    </div>
  );
}
