"use client";

import { useEffect, useState } from "react";

interface Row {
  id: string;
  displayName: string;
  via: "steam" | "phatt-id" | "local";
  steamId: string | null;
  invitedBy: string | null;
  createdAt: string;
  shadowbannedAt: string | null;
  isSelf: boolean;
}

/**
 * PHA-5779 — owner-only "who counts" list in /settings. Every player, how they
 * joined, and a Count / Hidden toggle. Hidden = shadowbanned: they keep using
 * the app, nobody else sees them, their picks feed nothing shared.
 * The API returns 403 for non-owners, at which point this renders nothing.
 */
export function AdminShadowban() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  /** null = hide the section (non-owner / unreachable). */
  async function fetchRows(): Promise<Row[] | null> {
    const res = await fetch("/api/admin/shadowban", { cache: "no-store" }).catch(() => null);
    if (!res || !res.ok) return null;
    return ((await res.json()) as { players: Row[] }).players;
  }

  function apply(next: Row[] | null) {
    if (next === null) setHidden(true);
    else setRows(next);
  }

  async function load() {
    apply(await fetchRows());
  }

  useEffect(() => {
    let cancelled = false;
    fetchRows().then((next) => {
      if (!cancelled) apply(next);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  async function toggle(row: Row) {
    const on = row.shadowbannedAt == null;
    const msg = on
      ? `Hide "${row.displayName}"?\n\nThey keep using Hotline, but nobody else sees them and their picks stop counting. They get a note to contact you.`
      : `Let "${row.displayName}" count again?\n\nThey reappear on every board on the next page load.`;
    if (!confirm(msg)) return;
    setBusy(row.id);
    try {
      const res = await fetch("/api/admin/shadowban", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ playerId: row.id, on }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
        alert(`Failed: ${body.message ?? body.error ?? res.statusText}`);
      }
      await load();
    } finally {
      setBusy(null);
    }
  }

  if (hidden) return null;

  return (
    <section className="sec" id="who-counts">
      <div className="chap-h">
        <span className="n">Admin</span>
        <h2>Who counts</h2>
        <p>
          Hidden players can still use the app, but only they can see themselves. Their picks never touch the
          leaderboard, stats or coins.
        </p>
      </div>
      {rows === null ? (
        <p className="muted nf-small">Loading…</p>
      ) : (
        <ul className="list nf-admin-list">
          {rows.map((row) => (
            <li key={row.id} className="row">
              <div className="nf-admin-who">
                <div className="t">
                  {row.displayName}
                  {row.shadowbannedAt ? " · hidden" : ""}
                </div>
                <div className="s mono">
                  {row.via}
                  {row.invitedBy ? ` · invited by ${row.invitedBy}` : " · no invite"} · joined{" "}
                  {new Date(row.createdAt).toISOString().slice(0, 10)}
                </div>
              </div>
              {!row.isSelf && (
                <button
                  type="button"
                  onClick={() => toggle(row)}
                  disabled={busy === row.id}
                  className={`btn-ghost nf-btn-sm${row.shadowbannedAt ? "" : " nf-danger"}`}
                >
                  {busy === row.id ? "…" : row.shadowbannedAt ? "Let count" : "Hide"}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
