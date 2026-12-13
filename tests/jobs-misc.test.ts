import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { bearerToken, secretMatches } from "@/lib/jobs/auth";
import { parseJobsConfig } from "@/lib/jobs/config";
import { SubrequestBudget } from "@/lib/jobs/budget";
import { jobsHealth } from "@/lib/jobs/health";
import { composeReminderEmail } from "@/lib/jobs/reminder-email";

describe("secret check", () => {
  it("accepts only the exact secret", async () => {
    expect(await secretMatches("abc", "abc")).toBe(true);
    for (const wrong of ["abd", "ab", "abcd", "", null, "ABC"]) expect(await secretMatches(wrong, "abc"), String(wrong)).toBe(false);
    expect(await secretMatches("abc", "")).toBe(false);
    // Two empty values are equal, but an unset secret must never let an empty header in.
    expect(await secretMatches("", "")).toBe(false);
    expect(await secretMatches(null, "")).toBe(false);
  });
  it("reads only a bearer token", () => {
    expect(bearerToken("Bearer abc")).toBe("abc");
    for (const h of [null, "", "abc", "Basic abc", "Bearer", "Bearer a b", "bearer abc"]) expect(bearerToken(h), String(h)).toBeNull();
  });
});

describe("job settings", () => {
  const good = "x".repeat(32);
  it("needs a secret of at least 32 characters, and treats blanks as unset", () => {
    expect(parseJobsConfig({ JOBS_SECRET: good, JOBS_MAX_SUBREQUESTS: "" })).toEqual({ secret: good, maxSubrequests: 40 });
    for (const secret of [undefined, "", "  ", "x".repeat(31)]) expect(() => parseJobsConfig({ JOBS_SECRET: secret })).toThrow(/JOBS_SECRET/);
  });
  it("keeps the call budget between 12 and 9000, because below 12 no step could run and 10,000 is the paid plan's own limit", () => {
    expect(parseJobsConfig({ JOBS_SECRET: good, JOBS_MAX_SUBREQUESTS: "900" }).maxSubrequests).toBe(900);
    for (const v of ["11", "9001", "abc", "-5", "40.5"]) expect(() => parseJobsConfig({ JOBS_SECRET: good, JOBS_MAX_SUBREQUESTS: v }), v).toThrow(/JOBS_MAX_SUBREQUESTS/);
  });
  it("never echoes a value in its error", () => {
    expect(() => parseJobsConfig({ JOBS_SECRET: "tooshortsecret" })).toThrow(expect.objectContaining({ message: expect.not.stringContaining("tooshortsecret") }));
  });
});

describe("the call budget", () => {
  it("takes nothing when there is not enough, and force always counts", () => {
    const b = new SubrequestBudget(3);
    expect(b.take(2)).toBe(true);
    expect(b.take(2)).toBe(false);
    expect(b.remaining).toBe(1);
    b.force(5);
    expect(b.spent).toBe(7);
    expect(b.remaining).toBe(0);
    expect(b.can(1)).toBe(false);
  });
});

describe("jobs health", () => {
  const now = new Date("2026-12-11T12:00:00Z");
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString();
  const rows = (h: number | null, d: number | null) => [
    { job: "hourly" as const, lastRunAt: h === null ? null : hoursAgo(h), lastOkAt: h === null ? null : hoursAgo(h) },
    { job: "daily" as const, lastRunAt: d === null ? null : hoursAgo(d), lastOkAt: d === null ? null : hoursAgo(d) },
  ];
  it("is ok when both ran recently", () => { expect(jobsHealth(rows(0.5, 20), now)).toBe("ok"); });
  it("is late when the hourly job is more than three hours old, or the daily more than thirty-six", () => {
    expect(jobsHealth(rows(3.5, 20), now)).toBe("late");
    expect(jobsHealth(rows(0.5, 37), now)).toBe("late");
    expect(jobsHealth(rows(2.9, 35), now)).toBe("ok");
  });
  it("reports never_run for a new deployment, but late wins when one job has stopped", () => {
    expect(jobsHealth(rows(null, null), now)).toBe("never_run");
    expect(jobsHealth(rows(0.5, null), now)).toBe("never_run");
    expect(jobsHealth(rows(5, null), now)).toBe("late");
    expect(jobsHealth([], now)).toBe("never_run");
  });
  it("counts only a successful run: a failed recent run does not make a stopped job healthy", () => {
    expect(jobsHealth([{ job: "hourly", lastRunAt: hoursAgo(0.1), lastOkAt: hoursAgo(10) }, { job: "daily", lastRunAt: hoursAgo(1), lastOkAt: hoursAgo(1) }], now)).toBe("late");
  });
  it("treats an unreadable time as late", () => {
    expect(jobsHealth([{ job: "hourly", lastRunAt: "x", lastOkAt: "not a date" }, { job: "daily", lastRunAt: null, lastOkAt: hoursAgo(1) }], now)).toBe("late");
  });
});

describe("reminder wording", () => {
  const input = { reference: "DH-7K4M2", date: new Date("2026-12-14T10:00:00Z"), siteUrl: "https://digitalhub.example.com/" };
  it.each(["deletion_warning_1", "deletion_warning_2", "post_deletion_notice"] as const)("%s names the reference and links to the request page, in text and html", (kind) => {
    const m = composeReminderEmail(kind, input);
    expect(m.subject).toContain("DH-7K4M2");
    for (const body of [m.text, m.html]) expect(body).toContain("https://digitalhub.example.com/account/requests/DH-7K4M2");
    expect(m.text).toContain("Olutech Cyberworld DigitalHub");
  });
  it("gives the deletion date in Nigerian time on both warnings, and not on the notice", () => {
    expect(composeReminderEmail("deletion_warning_1", input).text).toContain("14 December 2026");
    expect(composeReminderEmail("deletion_warning_2", input).subject).toContain("14 December 2026");
    expect(composeReminderEmail("post_deletion_notice", input).text).not.toContain("14 December");
  });
  it("never promises that no copy exists anywhere, and says what is kept after deletion", () => {
    const all = (["deletion_warning_1", "deletion_warning_2", "post_deletion_notice"] as const).map((k) => composeReminderEmail(k, input).text).join(" ").toLowerCase();
    expect(all).not.toMatch(/no copy|permanently|guarantee|100 ?%|completely/);
    expect(composeReminderEmail("post_deletion_notice", input).text).toContain("short record");
  });
  it("escapes the reference in the html", () => {
    const m = composeReminderEmail("deletion_warning_1", { ...input, reference: '<b>"x"</b>' });
    expect(m.html).not.toContain("<b>");
  });
  it("uses no em dash", () => {
    for (const k of ["deletion_warning_1", "deletion_warning_2", "post_deletion_notice"] as const) expect(composeReminderEmail(k, input).text).not.toContain("\u2014");
  });
});

describe("secret generator and example settings", () => {
  it("prints a long random secret that the settings parser accepts, a different one each time", () => {
    const run = () => execFileSync("node", ["scripts/generate-jobs-secret.mjs"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    const a = run();
    expect(a).toMatch(/^JOBS_SECRET=[A-Za-z0-9_-]{43}$/);
    expect(run()).not.toBe(a);
    expect(() => parseJobsConfig({ JOBS_SECRET: a.replace("JOBS_SECRET=", "") })).not.toThrow();
  });
  it("ships .env.example with both job settings blank, and blank must load", () => {
    const text = readFileSync(".env.example", "utf8");
    expect(text).toMatch(/^JOBS_SECRET=$/m);
    expect(text).toMatch(/^JOBS_MAX_SUBREQUESTS=$/m);
    expect(() => parseJobsConfig({ JOBS_SECRET: "x".repeat(32), JOBS_MAX_SUBREQUESTS: "" })).not.toThrow();
  });
});
