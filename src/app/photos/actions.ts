"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { existsSync, mkdirSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { z } from "zod";
import { tmpdir } from "node:os";
import { importPdf } from "@/lib/pdf-import";
import { applyPhotoDocumentAssignment } from "@/lib/photo-actions";
import { getLocalWeeks, writeLocalWeeks } from "@/lib/local-sqlite-store";
import { manualReviewPhotoRoot } from "@/lib/photo-inbox";
import { organizeAssignedPhotos } from "@/lib/photo-organizer";
import { localProfilePath } from "@/lib/local-profile";
import { requireLocalDataMode } from "@/lib/data-mode";

const PhotoAssignmentSchema = z.object({
  path: z.string().min(1),
  weekStarting: z.string().min(1),
  documentType: z.enum(["daily_sheet", "roster", "payslip", "unknown"]),
  documentDate: z.string().transform((value) => value.trim() || null),
  employeeId: z.string().optional().transform(value => value?.trim() || undefined),
  note: z.string().transform((value) => value.trim() || null)
});

export async function assignPhoto(formData: FormData) {
  requireLocalDataMode();
  const input = PhotoAssignmentSchema.parse(Object.fromEntries(formData));
  const weeks = getLocalWeeks();
  if (input.documentType === "unknown" && input.employeeId && !weeks.some(week => week.employees.some(employee => employee.id === input.employeeId))) {
    throw new Error("Employee was not found.");
  }
  writeLocalWeeks(applyPhotoDocumentAssignment(weeks, input));
  revalidatePath("/photos");
  revalidatePath("/weeks");
  revalidatePath("/weeks", "layout");
  revalidatePath("/employees/[employeeId]", "page");
}

export async function organizePhotos() {
  requireLocalDataMode();
  organizeAssignedPhotos();
  revalidatePath("/photos");
  revalidatePath("/weeks");
  revalidatePath("/employees/[employeeId]", "page");
}

const supportedImageExtensions = new Set([".jpg", ".jpeg", ".png", ".webp"]);
const maxUploadBytes = 20 * 1024 * 1024;

function inboxFilename(filename: string) {
  const extension = extname(filename).toLowerCase();
  const name = basename(filename, extension).replace(/[^a-z0-9._-]+/gi, "-").replace(/^-+|-+$/g, "") || "photo";
  return `${name}${extension}`;
}

function availablePath(directory: string, filename: string) {
  const extension = extname(filename);
  const name = basename(filename, extension);
  let index = 1;
  let path = join(directory, filename);
  while (existsSync(path)) {
    index += 1;
    path = join(directory, `${name}-${index}${extension}`);
  }
  return path;
}

export async function uploadPhotos(formData: FormData) {
  requireLocalDataMode();
  const files = formData.getAll("photos").filter((value): value is File => value instanceof File && value.size > 0);
  const accepted = files.filter((file) => (extname(file.name).toLowerCase() === ".pdf" ? file.size <= 100 * 1024 * 1024 : supportedImageExtensions.has(extname(file.name).toLowerCase()) && file.size <= maxUploadBytes));
  if (accepted.length === 0) redirect("/photos?uploadError=Choose+JPEG%2C+PNG%2C+WebP+images+under+20+MB+or+PDFs+under+100+MB.");

  const directory = localProfilePath(manualReviewPhotoRoot);
  mkdirSync(directory, { recursive: true });
  let pages = 0;
  let failure: string | null = null;
  for (const file of accepted) {
    if (extname(file.name).toLowerCase() === ".pdf") {
      const temporary = mkdtempSync(join(tmpdir(), "shiftlens-pdf-"));
      try {
        const path = join(temporary, inboxFilename(file.name));
        writeFileSync(path, Buffer.from(await file.arrayBuffer()));
        pages += (await importPdf(path)).pageCount;
      } catch (error) {
        failure = error instanceof Error ? error.message : "PDF import failed.";
      } finally {
        rmSync(temporary, { recursive: true, force: true });
      }
    } else {
      writeFileSync(availablePath(directory, inboxFilename(file.name)), Buffer.from(await file.arrayBuffer()));
      pages += 1;
    }
  }

  revalidatePath("/photos");
  redirect(`/photos?${failure ? `uploadError=${encodeURIComponent(failure)}&` : ""}uploaded=${pages}${accepted.length === files.length ? "" : `&skipped=${files.length - accepted.length}`}`);
}
