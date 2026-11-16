import { describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { closeLocalDatabase, createLocalEmployee, getLocalWeeks, getLocalWorkflowValue, resolveLocalRosterName } from "@/lib/local-sqlite-store";
import { unmatchedRosterNames } from "@/lib/roster-extraction-state";

describe("explicit roster identity matching", () => {
  it("links aliases and creates people only on explicit choice, with collisions blocked and an audit", () => {
    const profile = mkdtempSync(join(tmpdir(), "shiftlens-fictional-names-"));
    const previous = process.env.SHIFT_LENS_PROFILE_DIR;
    process.env.SHIFT_LENS_PROFILE_DIR = profile;
    mkdirSync(join(profile, "data"));
    const seed = new Database(join(profile, "data", "shiftlens.sqlite"));
    seed.exec("CREATE TABLE companies (id TEXT PRIMARY KEY NOT NULL,business_name TEXT NOT NULL,schema_version INTEGER NOT NULL);INSERT INTO companies VALUES ('fictional','Fictional business',1)");
    seed.close();
    try {
      getLocalWeeks();
      const alpha = createLocalEmployee("Fictional Alpha", []);
      const beta = createLocalEmployee("Fictional Beta", []);
      expect(resolveLocalRosterName({ rawName: "Al", employeeId: alpha.id }).id).toBe(alpha.id);
      expect(() => resolveLocalRosterName({ rawName: "Al", employeeId: beta.id })).toThrow("already belongs");
      expect(() => resolveLocalRosterName({ rawName: "New label", displayName: "Fictional Alpha" })).toThrow("already exists");
      const created = resolveLocalRosterName({ rawName: "Gamma", displayName: "Fictional Gamma" });
      expect(created.displayName).toBe("Fictional Gamma");
      const audit = getLocalWorkflowValue("roster:name-audit") as unknown[];
      expect(audit).toHaveLength(2);
      const db = new Database(join(profile, "data", "shiftlens.sqlite"), { readonly: true });
      expect(db.prepare("SELECT count(*) AS n FROM local_shifts").get()).toEqual({ n: 0 });
      expect(db.prepare("SELECT count(*) AS n FROM local_payroll_entries").get()).toEqual({ n: 0 });
      db.close();
    } finally {
      closeLocalDatabase();
      if (previous === undefined) delete process.env.SHIFT_LENS_PROFILE_DIR; else process.env.SHIFT_LENS_PROFILE_DIR = previous;
      rmSync(profile, { recursive: true, force: true });
    }
  });
  it("recognises legacy unmatched-name warnings without assigning an identity", () => {
    expect(unmatchedRosterNames(["Roster OCR: unmatched printed employee 'Fictional Label'. Resolve the identity before importing their planned hours."], null)).toEqual(["Fictional Label"]);
  });
});
