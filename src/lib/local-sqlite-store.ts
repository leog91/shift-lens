import { randomUUID } from "node:crypto";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";
import { employeeLabelKey } from "@/domain/reconciliation/matching";
import type { LocalWeek } from "./week-data";
import { localProfilePath } from "./local-profile";
import { projectVerifiedData, publishedWeekHashes } from "./sync/projection";

type WeekRow = { id: string; week_starting: string; status: string };
type EmployeeRow = { id: string; display_name: string; active: number };
type DocumentRow = { id: string; document_type: LocalWeek["documents"][number]["documentType"]; document_date: string | null; filename: string; path: string; quality_warnings_json: string };
type ShiftRow = { id: string; employee_id: string; employee_name: string; date: string; start_time: string | null; finish_time: string | null; break_minutes: number | null; status: LocalWeek["shifts"][number]["status"]; source_document: string | null; source_document_id: string | null; source_row_id: string | null; uncertain_fields_json: string; extraction_json: string | null; corrections_json: string; dismissal_json: string | null; review_history_json: string; weekly_review_json: string };
type RosterEstimateRow = { id: string; employee_id: string; employee_name: string; date: string; start_time: string; finish_time: string; break_minutes: number | null; source_document: string | null; status: "extracted" | "confirmed" | "manually_entered"; raw_finish_time: string | null; review_reason: string | null; weekly_review_json: string };
type RosterAssignmentRow = { id: string; employee_id: string; employee_name: string; date: string; type: "standby" | "office" | "stock"; raw_value: string; source_document: string };
type PayrollRow = { employee_id: string; employee_name: string; verified: number } & (
  { ordinary_paid_minutes: number; sunday_paid_minutes: number; other_paid_minutes: number; displayed_total_paid_minutes: number | null } |
  { ordinary_paid_minutes: null; sunday_paid_minutes: null; other_paid_minutes: null; displayed_total_paid_minutes: number }
);
type ReviewRow = LocalWeek["reviewItems"][number];

const createPayrollTable = `
  CREATE TABLE IF NOT EXISTS local_payroll_entries (
    week_id TEXT NOT NULL,
    employee_id TEXT NOT NULL,
    employee_name TEXT NOT NULL,
    ordinary_paid_minutes INTEGER,
    sunday_paid_minutes INTEGER,
    other_paid_minutes INTEGER,
    displayed_total_paid_minutes INTEGER,
    verified INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (week_id, employee_id),
    CHECK (
      (ordinary_paid_minutes IS NOT NULL AND sunday_paid_minutes IS NOT NULL AND other_paid_minutes IS NOT NULL)
      OR (ordinary_paid_minutes IS NULL AND sunday_paid_minutes IS NULL AND other_paid_minutes IS NULL AND displayed_total_paid_minutes IS NOT NULL)
    )
  );
`;

export function localDatabasePath() {
  return localProfilePath("data", "shiftlens.sqlite");
}

export async function backupLocalDatabase(destinationPath: string) {
  await openDatabase().backup(destinationPath);
}

// One handle per profile file. Opening, re-running every migration check, and
// closing on each read made a page render cost one full open per query.
let connection: { path: string; database: Database.Database } | null = null;

export function closeLocalDatabase() {
  connection?.database.close();
  connection = null;
}

function openDatabase(path = localDatabasePath()) {
  if (connection?.path === path && connection.database.open) return connection.database;
  closeLocalDatabase();
  const database = createDatabase(path);
  migrateLegacyJson(database);
  migrateSnapshots(database);
  connection = { path, database };
  return database;
}

function createDatabase(path: string) {
  mkdirSync(dirname(path), { recursive: true });
  const database = new Database(path);
  database.pragma("foreign_keys = ON");
  database.exec(`
    CREATE TABLE IF NOT EXISTS companies (
      id TEXT PRIMARY KEY NOT NULL,
      business_name TEXT NOT NULL,
      schema_version INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS profile_settings (
      key TEXT PRIMARY KEY NOT NULL,
      value_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS local_employees (
      id TEXT PRIMARY KEY NOT NULL,
      company_id TEXT NOT NULL,
      display_name TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE IF NOT EXISTS local_employee_aliases (
      employee_id TEXT NOT NULL,
      alias TEXT NOT NULL,
      PRIMARY KEY (employee_id, alias)
    );
    CREATE TABLE IF NOT EXISTS local_weeks (
      id TEXT PRIMARY KEY NOT NULL,
      company_id TEXT NOT NULL,
      week_starting TEXT NOT NULL,
      status TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS local_documents (
      id TEXT PRIMARY KEY NOT NULL,
      week_id TEXT NOT NULL,
      document_type TEXT NOT NULL,
      document_date TEXT,
      filename TEXT NOT NULL,
      path TEXT NOT NULL,
      quality_warnings_json TEXT NOT NULL DEFAULT '[]'
    );
    CREATE TABLE IF NOT EXISTS local_photo_assignments (
      path TEXT PRIMARY KEY NOT NULL,
      week_id TEXT NOT NULL,
      week_starting TEXT NOT NULL,
      document_type TEXT NOT NULL,
      document_date TEXT,
      note TEXT,
      employee_id TEXT
    );
    CREATE TABLE IF NOT EXISTS local_shifts (
      id TEXT PRIMARY KEY NOT NULL,
      week_id TEXT NOT NULL,
      employee_id TEXT NOT NULL,
      employee_name TEXT NOT NULL,
      date TEXT NOT NULL,
      start_time TEXT,
      finish_time TEXT,
      break_minutes INTEGER,
      status TEXT NOT NULL,
      source_document TEXT,
      source_document_id TEXT,
      source_row_id TEXT,
      uncertain_fields_json TEXT NOT NULL DEFAULT '[]',
      extraction_json TEXT,
      corrections_json TEXT NOT NULL DEFAULT '[]',
      review_history_json TEXT NOT NULL DEFAULT '[]',
      dismissal_json TEXT
    );
    CREATE TABLE IF NOT EXISTS local_roster_estimates (
      id TEXT PRIMARY KEY NOT NULL,
      week_id TEXT NOT NULL,
      employee_id TEXT NOT NULL,
      employee_name TEXT NOT NULL,
      date TEXT NOT NULL,
      start_time TEXT NOT NULL,
      finish_time TEXT NOT NULL,
      break_minutes INTEGER,
      source_document TEXT,
      status TEXT NOT NULL,
      raw_finish_time TEXT,
      review_reason TEXT
    );
    CREATE TABLE IF NOT EXISTS local_roster_assignments (
      id TEXT PRIMARY KEY NOT NULL,
      week_id TEXT NOT NULL,
      employee_id TEXT NOT NULL,
      employee_name TEXT NOT NULL,
      date TEXT NOT NULL,
      type TEXT NOT NULL,
      raw_value TEXT NOT NULL,
      source_document TEXT NOT NULL
    );
    ${createPayrollTable}
    CREATE TABLE IF NOT EXISTS local_review_items (
      id TEXT PRIMARY KEY NOT NULL,
      week_id TEXT NOT NULL,
      employee_name TEXT NOT NULL,
      filename TEXT NOT NULL,
      document_path TEXT,
      review_type TEXT,
      raw TEXT,
      proposed TEXT,
      reason TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS profile_weeks (
      id TEXT PRIMARY KEY NOT NULL,
      week_starting TEXT NOT NULL,
      payload_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS verified_sync_outbox (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      revision INTEGER NOT NULL,
      payload_json TEXT NOT NULL,
      payload_hash TEXT NOT NULL,
      acknowledged_revision INTEGER NOT NULL DEFAULT 0,
      acknowledged_target TEXT,
      acknowledged_weeks_json TEXT,
      last_synced_at TEXT,
      last_error TEXT
    );
  `);
  const hasWeekAcknowledgements = () => (database.prepare("PRAGMA table_info(verified_sync_outbox)").all() as Array<{ name: string }>)
    .some(column => column.name === "acknowledged_weeks_json");
  if (!hasWeekAcknowledgements()) {
    database.transaction(() => {
      if (hasWeekAcknowledgements()) return;
      database.exec("ALTER TABLE verified_sync_outbox ADD COLUMN acknowledged_weeks_json TEXT");
      const synced = database.prepare(`SELECT payload_json FROM verified_sync_outbox
        WHERE revision = acknowledged_revision AND acknowledged_target IS NOT NULL`).get() as { payload_json: string } | undefined;
      if (synced) database.prepare("UPDATE verified_sync_outbox SET acknowledged_weeks_json = ? WHERE id = 1")
        .run(JSON.stringify(publishedWeekHashes(synced.payload_json)));
    }).immediate();
  }
  const payrollColumns = () => database.prepare("PRAGMA table_info(local_payroll_entries)").all() as Array<{ name: string; notnull: number }>;
  const hasLegacyPayroll = () => payrollColumns().some(column => column.name === "ordinary_paid_minutes" && column.notnull === 1);
  if (hasLegacyPayroll()) {
    database.transaction(() => {
      if (!hasLegacyPayroll()) return;
      const verified = payrollColumns().some(column => column.name === "verified") ? "verified" : "0";
      database.exec(`
        ALTER TABLE local_payroll_entries RENAME TO local_payroll_entries_legacy;
        ${createPayrollTable}
        INSERT INTO local_payroll_entries (week_id, employee_id, employee_name, ordinary_paid_minutes, sunday_paid_minutes, other_paid_minutes, displayed_total_paid_minutes, verified)
        SELECT week_id, employee_id, employee_name, ordinary_paid_minutes, sunday_paid_minutes, other_paid_minutes, displayed_total_paid_minutes, ${verified} FROM local_payroll_entries_legacy;
        DROP TABLE local_payroll_entries_legacy;
      `);
    }).immediate();
  }
  const shiftColumns = database.prepare("PRAGMA table_info(local_shifts)").all() as Array<{ name: string }>;
  const addShiftColumn = (name: string, definition: string) => { if (!shiftColumns.some((column) => column.name === name)) database.exec(`ALTER TABLE local_shifts ADD COLUMN ${name} ${definition}`); };
  addShiftColumn("source_document_id", "TEXT");
  addShiftColumn("source_row_id", "TEXT");
  addShiftColumn("uncertain_fields_json", "TEXT NOT NULL DEFAULT '[]'");
  addShiftColumn("extraction_json", "TEXT");
  addShiftColumn("corrections_json", "TEXT NOT NULL DEFAULT '[]'");
  addShiftColumn("dismissal_json", "TEXT");
  addShiftColumn("review_history_json", "TEXT NOT NULL DEFAULT '[]'");
  addShiftColumn("weekly_review_json", "TEXT NOT NULL DEFAULT '[]'");
  const hasPhotoEmployee = () => (database.prepare("PRAGMA table_info(local_photo_assignments)").all() as Array<{ name: string }>)
    .some(column => column.name === "employee_id");
  if (!hasPhotoEmployee()) {
    database.transaction(() => {
      if (!hasPhotoEmployee()) database.exec("ALTER TABLE local_photo_assignments ADD COLUMN employee_id TEXT");
    }).immediate();
  }
  database.prepare("UPDATE companies SET schema_version = MAX(schema_version, 5)").run();
  const rosterEstimateColumns = database.prepare("PRAGMA table_info(local_roster_estimates)").all() as Array<{ name: string }>;
  const breakColumn = rosterEstimateColumns.find((column) => column.name === "break_minutes") as { name: string; notnull?: number } | undefined;
  if (breakColumn?.notnull || !rosterEstimateColumns.some((column) => column.name === "status")) {
    database.exec(`
      ALTER TABLE local_roster_estimates RENAME TO local_roster_estimates_legacy;
      CREATE TABLE local_roster_estimates (
        id TEXT PRIMARY KEY NOT NULL,
        week_id TEXT NOT NULL,
        employee_id TEXT NOT NULL,
        employee_name TEXT NOT NULL,
        date TEXT NOT NULL,
        start_time TEXT NOT NULL,
        finish_time TEXT NOT NULL,
        break_minutes INTEGER,
        source_document TEXT,
        status TEXT NOT NULL DEFAULT 'manually_entered',
        raw_finish_time TEXT,
        review_reason TEXT
      );
      INSERT INTO local_roster_estimates (id, week_id, employee_id, employee_name, date, start_time, finish_time, break_minutes, source_document, status, raw_finish_time, review_reason)
      SELECT id, week_id, employee_id, employee_name, date, start_time, finish_time, break_minutes, source_document, 'manually_entered', NULL, NULL FROM local_roster_estimates_legacy;
      DROP TABLE local_roster_estimates_legacy;
    `);
  } else {
    if (!rosterEstimateColumns.some((column) => column.name === "raw_finish_time")) database.exec("ALTER TABLE local_roster_estimates ADD COLUMN raw_finish_time TEXT");
    if (!rosterEstimateColumns.some((column) => column.name === "review_reason")) database.exec("ALTER TABLE local_roster_estimates ADD COLUMN review_reason TEXT");
  }
  if (!rosterEstimateColumns.some((column) => column.name === "weekly_review_json")) database.exec("ALTER TABLE local_roster_estimates ADD COLUMN weekly_review_json TEXT NOT NULL DEFAULT '[]'");
  return database;
}

function legacyWeeks() {
  const primaryPath = localProfilePath("data", "local-week.json");
  const extraPath = localProfilePath("data", "local-extra-weeks.json");
  if (!existsSync(primaryPath)) return [];
  const primary = JSON.parse(readFileSync(primaryPath, "utf8")) as LocalWeek;
  const extra = existsSync(extraPath) ? JSON.parse(readFileSync(extraPath, "utf8")) as LocalWeek[] : [];
  return primary.weekStarting ? [primary, ...extra.filter((week) => week.id !== primary.id)] : extra;
}

function legacySettings() {
  const path = localProfilePath("data", "local-settings.json");
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {};
}

function legacyCompany() {
  const path = localProfilePath("profile.json");
  if (!existsSync(path)) return { id: "company-migrated-local-profile", businessName: "Migrated local profile" };
  const value = JSON.parse(readFileSync(path, "utf8")) as { businessName?: unknown };
  const businessName = typeof value.businessName === "string" && value.businessName.trim() ? value.businessName.trim() : "Migrated local profile";
  const slug = businessName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "migrated-local-profile";
  return { id: `company-${slug}`, businessName };
}

function companyId(database: Database.Database) {
  const company = database.prepare("SELECT id FROM companies LIMIT 1").get() as { id: string } | undefined;
  if (!company) throw new Error("No local profile database exists. Run bun run profile:init first.");
  return company.id;
}

const weekTables = ["local_documents", "local_photo_assignments", "local_shifts", "local_roster_estimates", "local_roster_assignments", "local_payroll_entries", "local_review_items"];

function deleteWeek(database: Database.Database, weekId: string) {
  for (const table of weekTables) database.prepare(`DELETE FROM ${table} WHERE week_id = ?`).run(weekId);
  database.prepare("DELETE FROM local_weeks WHERE id = ?").run(weekId);
}

type ColumnValue = string | number | null;
type Row = Record<string, ColumnValue>;

// Rewriting every row of a week to change one field made each edit cost the
// whole week. Replace only the rows that were added, removed, or altered.
function syncWeekTable(database: Database.Database, weekId: string, table: string, keyColumn: string, rows: Row[]) {
  const existing = database.prepare(`SELECT * FROM ${table} WHERE week_id = ?`).all(weekId) as Row[];
  const incoming = new Map(rows.map((row) => [String(row[keyColumn]), row]));
  const remove = database.prepare(`DELETE FROM ${table} WHERE week_id = ? AND ${keyColumn} = ?`);
  for (const row of existing) {
    const key = String(row[keyColumn]);
    if (!incoming.has(key)) remove.run(weekId, key);
  }
  if (rows.length === 0) return;
  const current = new Map(existing.map((row) => [String(row[keyColumn]), row]));
  const columns = Object.keys(rows[0]);
  const replace = database.prepare(`INSERT OR REPLACE INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`);
  for (const row of rows) {
    const stored = current.get(String(row[keyColumn]));
    if (stored && columns.every((column) => stored[column] === row[column])) continue;
    replace.run(...columns.map((column) => row[column]));
  }
}

function writeWeek(database: Database.Database, company: string, week: LocalWeek) {
  database.prepare("INSERT INTO local_weeks (id, company_id, week_starting, status) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET company_id = excluded.company_id, week_starting = excluded.week_starting, status = excluded.status").run(week.id, company, week.weekStarting, week.status);
  const employee = database.prepare("INSERT INTO local_employees (id, company_id, display_name, active) VALUES (?, ?, ?, 1) ON CONFLICT(id) DO UPDATE SET display_name = excluded.display_name, company_id = excluded.company_id");
  const alias = database.prepare("INSERT OR IGNORE INTO local_employee_aliases (employee_id, alias) VALUES (?, ?)");
  for (const person of week.employees) {
    employee.run(person.id, company, person.displayName);
    for (const value of person.aliases) alias.run(person.id, value);
  }

  syncWeekTable(database, week.id, "local_documents", "id", week.documents.map((item) => ({
    id: item.id, week_id: week.id, document_type: item.documentType, document_date: item.documentDate, filename: item.filename, path: item.path, quality_warnings_json: JSON.stringify(item.qualityWarnings)
  })));
  syncWeekTable(database, week.id, "local_photo_assignments", "path", (week.photoAssignments ?? []).map((item) => ({
    path: item.path, week_id: week.id, week_starting: item.weekStarting, document_type: item.documentType, document_date: item.documentDate, note: item.note, employee_id: item.employeeId ?? null
  })));
  syncWeekTable(database, week.id, "local_shifts", "id", week.shifts.map((item) => ({
    id: item.id, week_id: week.id, employee_id: item.employeeId, employee_name: item.employeeName, date: item.date, start_time: item.startTime, finish_time: item.finishTime, break_minutes: item.breakMinutes, status: item.status, source_document: item.sourceDocument ?? null, source_document_id: item.sourceDocumentId ?? null, source_row_id: item.sourceRowId ?? null, uncertain_fields_json: JSON.stringify(item.uncertainFields ?? []), extraction_json: item.extraction ? JSON.stringify(item.extraction) : null, corrections_json: JSON.stringify(item.corrections ?? []), dismissal_json: item.dismissal ? JSON.stringify(item.dismissal) : null, review_history_json: JSON.stringify(item.reviewHistory ?? []), weekly_review_json: JSON.stringify(item.weeklyReviewHistory ?? [])
  })));
  syncWeekTable(database, week.id, "local_roster_estimates", "id", (week.rosterEstimates ?? []).map((item) => ({
    id: item.id, week_id: week.id, employee_id: item.employeeId, employee_name: item.employeeName, date: item.date, start_time: item.startTime, finish_time: item.finishTime, break_minutes: item.breakMinutes, source_document: item.sourceDocument, status: item.status, raw_finish_time: item.rawFinishTime, review_reason: item.reviewReason, weekly_review_json: JSON.stringify(item.weeklyReviewHistory ?? [])
  })));
  syncWeekTable(database, week.id, "local_roster_assignments", "id", (week.rosterAssignments ?? []).map((item) => ({
    id: item.id, week_id: week.id, employee_id: item.employeeId, employee_name: item.employeeName, date: item.date, type: item.type, raw_value: item.rawValue, source_document: item.sourceDocument
  })));
  syncWeekTable(database, week.id, "local_payroll_entries", "employee_id", week.payroll.map((item) => ({
    week_id: week.id, employee_id: item.employeeId, employee_name: item.employeeName, ordinary_paid_minutes: item.ordinaryPaidMinutes, sunday_paid_minutes: item.sundayPaidMinutes, other_paid_minutes: item.otherPaidMinutes, displayed_total_paid_minutes: item.displayedTotalPaidMinutes, verified: item.verified === true ? 1 : 0
  })));
  syncWeekTable(database, week.id, "local_review_items", "id", week.reviewItems.map((item) => ({
    id: item.id, week_id: week.id, employee_name: item.employeeName, filename: item.filename, document_path: item.documentPath ?? null, review_type: item.reviewType ?? null, raw: item.raw, proposed: item.proposed, reason: item.reason
  })));
}

function migrateSnapshots(database: Database.Database) {
  const snapshots = database.prepare("SELECT payload_json FROM profile_weeks").all() as Array<{ payload_json: string }>;
  if (snapshots.length === 0) return;
  const company = companyId(database);
  const migrate = database.transaction(() => {
    for (const snapshot of snapshots) writeWeek(database, company, JSON.parse(snapshot.payload_json) as LocalWeek);
    database.prepare("DELETE FROM profile_weeks").run();
  });
  migrate();
}

function migrateLegacyJson(database: Database.Database) {
  const hasCompany = database.prepare("SELECT 1 FROM companies LIMIT 1").get();
  if (hasCompany) return;
  const weeks = legacyWeeks();
  if (weeks.length === 0) return;
  const company = legacyCompany();
  const importData = database.transaction(() => {
    database.prepare("INSERT INTO companies (id, business_name, schema_version) VALUES (?, ?, 1)").run(company.id, company.businessName);
    database.prepare("INSERT INTO profile_settings (key, value_json) VALUES ('settings', ?)").run(JSON.stringify(legacySettings()));
    const insert = database.prepare("INSERT INTO profile_weeks (id, week_starting, payload_json) VALUES (?, ?, ?)");
    for (const week of weeks) insert.run(week.id, week.weekStarting, JSON.stringify(week));
  });
  importData();
}

function withDatabase<T>(operation: (database: Database.Database) => T) {
  const path = localDatabasePath();
  if (!existsSync(path) && !existsSync(localProfilePath("data", "local-week.json"))) return null;
  return operation(openDatabase(path));
}

function aliasesByEmployee(database: Database.Database) {
  const aliases = new Map<string, string[]>();
  for (const row of database.prepare("SELECT employee_id, alias FROM local_employee_aliases ORDER BY alias").all() as Array<{ employee_id: string; alias: string }>) {
    aliases.set(row.employee_id, [...(aliases.get(row.employee_id) ?? []), row.alias]);
  }
  return aliases;
}

function readWeek(database: Database.Database, row: WeekRow): LocalWeek {
  const aliases = aliasesByEmployee(database);
  const employees = (database.prepare("SELECT DISTINCT e.id, e.display_name, e.active FROM local_employees e JOIN local_shifts s ON s.employee_id = e.id WHERE s.week_id = ? UNION SELECT DISTINCT e.id, e.display_name, e.active FROM local_employees e JOIN local_payroll_entries p ON p.employee_id = e.id WHERE p.week_id = ? UNION SELECT DISTINCT e.id, e.display_name, e.active FROM local_employees e WHERE e.company_id = ? ORDER BY display_name").all(row.id, row.id, companyId(database)) as EmployeeRow[]).map((employee) => ({
    id: employee.id,
    displayName: employee.display_name,
    aliases: aliases.get(employee.id) ?? []
  }));
  const documents = (database.prepare("SELECT id, document_type, document_date, filename, path, quality_warnings_json FROM local_documents WHERE week_id = ? ORDER BY document_date, filename").all(row.id) as DocumentRow[]).map((document) => ({
    id: document.id,
    documentType: document.document_type,
    documentDate: document.document_date,
    filename: document.filename,
    path: document.path,
    qualityWarnings: JSON.parse(document.quality_warnings_json) as string[]
  }));
  const photoAssignments = (database.prepare("SELECT path, week_starting, document_type, document_date, note, employee_id FROM local_photo_assignments WHERE week_id = ? ORDER BY path").all(row.id) as Array<{ path: string; week_starting: string; document_type: LocalWeek["photoAssignments"][number]["documentType"]; document_date: string | null; note: string | null; employee_id: string | null }>).map((assignment) => ({
    path: assignment.path,
    weekStarting: assignment.week_starting,
    documentType: assignment.document_type,
    documentDate: assignment.document_date,
    note: assignment.note,
    ...(assignment.employee_id ? { employeeId: assignment.employee_id } : {})
  }));
  const shifts = (database.prepare("SELECT * FROM local_shifts WHERE week_id = ? ORDER BY date, employee_name, id").all(row.id) as ShiftRow[]).map((shift) => ({
    id: shift.id,
    employeeId: shift.employee_id,
    employeeName: shift.employee_name,
    date: shift.date,
    startTime: shift.start_time,
    finishTime: shift.finish_time,
    breakMinutes: shift.break_minutes,
    status: shift.status,
    sourceDocument: shift.source_document,
    sourceDocumentId: shift.source_document_id,
    sourceRowId: shift.source_row_id,
    uncertainFields: JSON.parse(shift.uncertain_fields_json || "[]"),
    extraction: shift.extraction_json ? JSON.parse(shift.extraction_json) : null,
    corrections: JSON.parse(shift.corrections_json || "[]"),
    weeklyReviewHistory: JSON.parse(shift.weekly_review_json),
    reviewHistory: JSON.parse(shift.review_history_json || "[]"),
    dismissal: shift.dismissal_json ? JSON.parse(shift.dismissal_json) : null
  }));
  const rosterEstimates = (database.prepare("SELECT * FROM local_roster_estimates WHERE week_id = ? ORDER BY date, employee_name, start_time, id").all(row.id) as RosterEstimateRow[]).map((estimate) => ({
    id: estimate.id,
    employeeId: estimate.employee_id,
    employeeName: estimate.employee_name,
    date: estimate.date,
    startTime: estimate.start_time,
    finishTime: estimate.finish_time,
    breakMinutes: estimate.break_minutes,
    sourceDocument: estimate.source_document,
    status: estimate.status,
    rawFinishTime: estimate.raw_finish_time,
    weeklyReviewHistory: JSON.parse(estimate.weekly_review_json),
    reviewReason: estimate.review_reason
  }));
  const rosterAssignments = (database.prepare("SELECT id, employee_id, employee_name, date, type, raw_value, source_document FROM local_roster_assignments WHERE week_id = ? ORDER BY date, employee_name").all(row.id) as RosterAssignmentRow[]).map((assignment) => ({
    id: assignment.id,
    employeeId: assignment.employee_id,
    employeeName: assignment.employee_name,
    date: assignment.date,
    type: assignment.type,
    rawValue: assignment.raw_value,
    sourceDocument: assignment.source_document
  }));
  const payroll = (database.prepare("SELECT employee_id, employee_name, ordinary_paid_minutes, sunday_paid_minutes, other_paid_minutes, displayed_total_paid_minutes, verified FROM local_payroll_entries WHERE week_id = ? ORDER BY employee_name").all(row.id) as PayrollRow[]).map((entry) => {
    const identity = { employeeId: entry.employee_id, employeeName: entry.employee_name, verified: entry.verified === 1 };
    if (entry.ordinary_paid_minutes === null) {
      return { ...identity, ordinaryPaidMinutes: null, sundayPaidMinutes: null, otherPaidMinutes: null, displayedTotalPaidMinutes: entry.displayed_total_paid_minutes };
    }
    return { ...identity, ordinaryPaidMinutes: entry.ordinary_paid_minutes, sundayPaidMinutes: entry.sunday_paid_minutes,
      otherPaidMinutes: entry.other_paid_minutes, displayedTotalPaidMinutes: entry.displayed_total_paid_minutes };
  });
  const storedItems = database.prepare("SELECT id, employee_name AS employeeName, filename, document_path AS documentPath, review_type AS reviewType, raw, proposed, reason FROM local_review_items WHERE week_id = ? ORDER BY id").all(row.id) as ReviewRow[];
  const reviewItems = storedItems.map(item => ({ ...item, documentPath: item.documentPath ?? undefined, reviewType: item.reviewType ?? undefined }));
  return { id: row.id, weekStarting: row.week_starting, status: row.status, documents, photoAssignments, employees, shifts, rosterEstimates, rosterAssignments, payroll, reviewItems };
}

export function getLocalWeeks(): LocalWeek[] {
  return withDatabase((database) => {
    const weeks = database.prepare("SELECT id, week_starting, status FROM local_weeks ORDER BY CASE WHEN week_starting = '' THEN 0 ELSE 1 END, week_starting DESC").all() as WeekRow[];
    return weeks.map((week) => readWeek(database, week));
  }) ?? [];
}

export function writeLocalWeeks(weeks: LocalWeek[]) {
  const database = openDatabase();
  const company = companyId(database);
  const replace = database.transaction(() => {
    const existing = database.prepare("SELECT id FROM local_weeks").all() as Array<{ id: string }>;
    for (const row of existing) if (!weeks.some((week) => week.id === row.id)) deleteWeek(database, row.id);
    for (const week of weeks) writeWeek(database, company, week);
    queueVerifiedSnapshot(database);
  });
  replace();
}

export function writeLocalWeek(week: LocalWeek) {
  const database = openDatabase();
  const company = companyId(database);
  database.transaction(() => {
    writeWeek(database, company, week);
    queueVerifiedSnapshot(database);
  })();
}

export function updateLocalWeek(weekId: string, edit: (week: LocalWeek) => LocalWeek | null) {
  const updated = withDatabase(database => database.transaction(() => {
    const row = database.prepare("SELECT id, week_starting, status FROM local_weeks WHERE id = ?").get(weekId) as WeekRow | undefined;
    if (!row) return false;
    const week = edit(readWeek(database, row));
    if (week) {
      writeWeek(database, companyId(database), week);
      queueVerifiedSnapshot(database);
    }
    return true;
  }).immediate());
  if (!updated) throw new Error("Week was not found.");
}

export function createLocalEmployee(displayName: string, aliases: string[]) {
  const database = openDatabase();
  const company = companyId(database);
  const name = displayName.trim();
  const existing = database.prepare("SELECT id FROM local_employees WHERE company_id = ? AND lower(display_name) = lower(?)").get(company, name) as { id: string } | undefined;
  if (existing) throw new Error("An employee with this name already exists.");
  const id = `employee-${randomUUID()}`;
  const insert = database.transaction(() => {
    database.prepare("INSERT INTO local_employees (id, company_id, display_name, active) VALUES (?, ?, ?, 1)").run(id, company, name);
    const alias = database.prepare("INSERT OR IGNORE INTO local_employee_aliases (employee_id, alias) VALUES (?, ?)");
    for (const value of aliases) alias.run(id, value);
  });
  insert();
  return { id, displayName: name, aliases };
}

export function getLocalSettingsValue() {
  return withDatabase((database) => {
    const row = database.prepare("SELECT value_json FROM profile_settings WHERE key = 'settings'").get() as { value_json: string } | undefined;
    return row ? JSON.parse(row.value_json) as unknown : {};
  }) ?? {};
}

export function getBusinessWorkflowValue() {
  return withDatabase(database => {
    const row = database.prepare("SELECT value_json FROM profile_settings WHERE key = 'business_workflow'").get() as { value_json: string } | undefined;
    return row ? JSON.parse(row.value_json) as unknown : null;
  }) ?? null;
}

export function setBusinessWorkflowValue(value: unknown) {
  const database = openDatabase();
  companyId(database);
  database.prepare("INSERT INTO profile_settings (key, value_json) VALUES ('business_workflow', ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json").run(JSON.stringify(value));
}

export function getExtractionSettingsValue(): unknown {
  return withDatabase(database => {
    const row = database.prepare("SELECT value_json FROM profile_settings WHERE key = 'extraction'").get() as { value_json: string } | undefined;
    return row ? JSON.parse(row.value_json) as unknown : null;
  });
}

export function setExtractionSettingsValue(value: unknown) {
  openDatabase().prepare("INSERT INTO profile_settings (key,value_json) VALUES ('extraction',?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json").run(JSON.stringify(value));
}

// Private workflow checkpoints live in SQLite so profile backups include them.
// Callers must enforce local mode; these are never part of verified-data sync.
export function getLocalWorkflowValue(key: string): unknown {
  if (!key.startsWith("roster:")) throw new Error("Invalid workflow key.");
  return withDatabase(database => {
    const row = database.prepare("SELECT value_json FROM profile_settings WHERE key = ?").get(key) as { value_json: string } | undefined;
    return row ? JSON.parse(row.value_json) as unknown : null;
  }) ?? null;
}

export function setLocalWorkflowValue(key: string, value: unknown) {
  if (!key.startsWith("roster:")) throw new Error("Invalid workflow key.");
  openDatabase().prepare("INSERT INTO profile_settings (key,value_json) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json").run(key, JSON.stringify(value));
}

export function resolveLocalRosterName(input: { rawName: string; employeeId?: string; displayName?: string }) {
  const database = openDatabase();
  const alias = input.rawName.trim();
  const aliasKey = employeeLabelKey(alias);
  if (!aliasKey) throw new Error("Employee label is empty.");
  return database.transaction(() => {
    const people = database.prepare("SELECT id,display_name FROM local_employees").all() as Array<{ id: string; display_name: string }>;
    const aliases = database.prepare("SELECT employee_id,alias FROM local_employee_aliases").all() as Array<{ employee_id: string; alias: string }>;
    const owners = new Set([
      ...people.filter(p => employeeLabelKey(p.display_name) === aliasKey).map(p => p.id),
      ...aliases.filter(a => employeeLabelKey(a.alias) === aliasKey).map(a => a.employee_id)
    ]);
    if (owners.size && (owners.size !== 1 || !input.employeeId || !owners.has(input.employeeId))) throw new Error("That label already belongs to another employee. Existing mappings were not changed.");
    let person = people.find(p => p.id === input.employeeId);
    if (input.displayName) {
      const nameKey = employeeLabelKey(input.displayName);
      if (people.some(p => employeeLabelKey(p.display_name) === nameKey)) throw new Error("An employee with that name already exists. Select them instead.");
      person = { id: `employee-${randomUUID()}`, display_name: input.displayName.trim() };
      database.prepare("INSERT INTO local_employees (id,company_id,display_name,active) VALUES (?,?,?,1)").run(person.id, companyId(database), person.display_name);
    }
    if (!person) throw new Error("Employee was not found.");
    database.prepare("INSERT OR IGNORE INTO local_employee_aliases (employee_id,alias) VALUES (?,?)").run(person.id, alias);
    const key = "roster:name-audit";
    const stored = database.prepare("SELECT value_json FROM profile_settings WHERE key=?").get(key) as { value_json: string } | undefined;
    const audit = stored ? JSON.parse(stored.value_json) as unknown[] : [];
    audit.push({ rawName: alias, employeeId: person.id, displayName: person.display_name, action: input.displayName ? "created_employee" : "linked_alias", timestamp: new Date().toISOString() });
    database.prepare("INSERT INTO profile_settings (key,value_json) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json").run(key, JSON.stringify(audit));
    return { id: person.id, displayName: person.display_name };
  })();
}

export type LocalSyncState = {
  revision: number; payload_json: string; acknowledged_revision: number;
  acknowledged_target: string | null; acknowledged_weeks_json: string | null;
  last_synced_at: string | null; last_error: string | null;
};

function queueVerifiedSnapshot(database: Database.Database) {
  // Full replacement snapshots coalesce offline edits and encode deletions without
  // ever keeping document data in the outbound queue. This runs in the edit transaction.
  const rows = database.prepare("SELECT id, week_starting, status FROM local_weeks ORDER BY id").all() as WeekRow[];
  const payload = JSON.stringify(projectVerifiedData(rows.map(row => readWeek(database, row))));
  const hash = createHash("sha256").update(payload).digest("hex");
  database.prepare(`INSERT INTO verified_sync_outbox (id, revision, payload_json, payload_hash)
    VALUES (1, 1, ?, ?) ON CONFLICT(id) DO UPDATE SET
    revision = revision + 1, payload_json = excluded.payload_json, payload_hash = excluded.payload_hash,
    last_error = NULL WHERE payload_hash != excluded.payload_hash`).run(payload, hash);
}

export function prepareLocalSync(): LocalSyncState | null {
  return withDatabase(database => database.transaction(() => {
    queueVerifiedSnapshot(database); // Initial catch-up, including migrated profiles/restores.
    return database.prepare("SELECT * FROM verified_sync_outbox WHERE id = 1").get() as LocalSyncState;
  })());
}

export function readLocalSyncState() {
  return withDatabase(database => database.prepare("SELECT revision, acknowledged_revision, acknowledged_target FROM verified_sync_outbox WHERE id = 1").get() as
    Pick<LocalSyncState, "revision" | "acknowledged_revision" | "acknowledged_target"> | undefined);
}

export function recordLocalSyncResult({ revision, payload_json }: Pick<LocalSyncState, "revision" | "payload_json">, target: string, error: string | null) {
  withDatabase(database => {
    if (error) database.prepare("UPDATE verified_sync_outbox SET last_error = ? WHERE id = 1 AND revision = ?").run(error, revision);
    else database.prepare(`UPDATE verified_sync_outbox SET acknowledged_revision = ?, acknowledged_target = ?, acknowledged_weeks_json = ?,
      last_synced_at = ?, last_error = CASE WHEN revision = ? THEN NULL ELSE last_error END
      WHERE id = 1 AND acknowledged_revision <= ?`).run(revision, target, JSON.stringify(publishedWeekHashes(payload_json)), new Date().toISOString(), revision, revision);
  });
}
