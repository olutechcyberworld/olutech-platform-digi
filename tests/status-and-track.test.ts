import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { stepsFinished, trackStates, TRACK_STEPS } from "@/lib/requests/track";
import { KNOWN_STATUSES, statusLabel, statusTone } from "@/lib/status";

const migration = readFileSync("supabase/migrations/20261126000200_tickets_money_documents.sql", "utf8");

/** The words of a `status ... check (status in (...))` list in the migration, found by the column's position in its table. */
function allowed(table: string): string[] {
  const start = migration.indexOf(`create table public.${table} `);
  const list = /status\s+text not null default '[a-z_]+' check \(status in \(([^)]*)\)/.exec(migration.slice(start));
  return [...(list?.[1].matchAll(/'([a-z_]+)'/g) ?? [])].map((m) => m[1]);
}

describe("status tones", () => {
  it("name every status a ticket or a payment can have, so none is shown with a guessed tone", () => {
    const tickets = allowed("tickets");
    const payments = allowed("payments");
    expect(tickets).toContain("awaiting_payment");
    expect(payments).toContain("awaiting_confirmation");
    for (const s of [...tickets, ...payments]) expect(KNOWN_STATUSES, s).toContain(s);
  });
  it("gives done states one tone, waiting states another, and attention states a third", () => {
    expect(["delivered", "completed", "paid"].map(statusTone)).toEqual(["ok", "ok", "ok"]);
    expect(["pending", "awaiting_confirmation", "in_progress"].map(statusTone)).toEqual(["wait", "wait", "wait"]);
    expect(["underpaid", "on_hold"].map(statusTone)).toEqual(["warn", "warn"]);
    expect(statusTone("failed")).toBe("bad");
  });
  it("reads a status it does not know as neutral, and writes the words without underscores", () => {
    expect(statusTone("some_future_status")).toBe("neutral");
    expect(statusLabel("awaiting_confirmation")).toBe("awaiting confirmation");
  });
});

describe("the request track", () => {
  const base = { purged: false };
  it("has the four steps the customer meets, in the order of the workflow", () => {
    expect(TRACK_STEPS).toEqual(["payment", "preparing", "delivered", "completed"]);
    // They follow the stages of the service workflow: payment, then the operator's work ("paid"), then delivery, then completion.
    const workflow = JSON.parse(readFileSync("config/services/cv.v1.json", "utf8")).workflow as { stages: { id: string }[] };
    const ids = workflow.stages.map((s) => s.id);
    expect(ids.indexOf("payment")).toBeLessThan(ids.indexOf("paid"));
    expect(ids.indexOf("paid")).toBeLessThan(ids.indexOf("delivered"));
    expect(ids).toContain("completed");
  });
  it("starts at payment while the money is not confirmed", () => {
    for (const paymentStatus of ["pending", "awaiting_confirmation", "underpaid", undefined, null]) {
      expect(stepsFinished({ ...base, ticketStatus: "awaiting_payment", paymentStatus })).toBe(0);
    }
  });
  it("moves on once the payment is paid or overpaid, and again when the documents are delivered", () => {
    expect(stepsFinished({ ...base, ticketStatus: "in_progress", paymentStatus: "paid" })).toBe(1);
    expect(stepsFinished({ ...base, ticketStatus: "in_progress", paymentStatus: "overpaid" })).toBe(1);
    expect(stepsFinished({ ...base, ticketStatus: "delivered", paymentStatus: "paid" })).toBe(2);
  });
  it("reads a request that is being worked on as paid, even when only its own status is known (the account list)", () => {
    expect(stepsFinished({ ...base, ticketStatus: "in_progress", paymentStatus: null })).toBe(1);
    expect(stepsFinished({ ...base, ticketStatus: "awaiting_payment", paymentStatus: null })).toBe(0);
  });
  it("is finished when the request is completed or its files have been deleted", () => {
    expect(stepsFinished({ ...base, ticketStatus: "completed", paymentStatus: "paid" })).toBe(4);
    expect(stepsFinished({ purged: true, ticketStatus: "delivered", paymentStatus: "paid" })).toBe(4);
  });
  it("draws no road for a request that ended without a result", () => {
    expect(stepsFinished({ ...base, ticketStatus: "expired", paymentStatus: "expired" })).toBeNull();
    expect(stepsFinished({ ...base, ticketStatus: "closed", paymentStatus: "paid" })).toBeNull();
    expect(stepsFinished({ ...base, ticketStatus: "awaiting_payment", paymentStatus: "refunded" })).toBeNull();
    expect(stepsFinished({ ...base, ticketStatus: "awaiting_payment", paymentStatus: "failed" })).toBeNull();
  });
  it("marks the steps done, the one current, and the rest still to come", () => {
    expect(trackStates(0)).toEqual(["current", "todo", "todo", "todo"]);
    expect(trackStates(2)).toEqual(["done", "done", "current", "todo"]);
    expect(trackStates(4)).toEqual(["done", "done", "done", "done"]);
  });
});
