# ShiftLens Usage Guide

ShiftLens compares confirmed handwritten actual hours with paid hours. It is local-first: original photos, documents, OCR, and review data stay local. Optional hosted mode automatically syncs only approved data fields after verification; employee names and verified hours are then stored privately online. The default workspace is fictional demo data; it cannot read or modify local files.

## Viewing Verified Data Online

One Vercel project can serve both experiences: signed-out visitors see the fictional demo, while owner email/password login opens the private, read-only verified-hours dashboard. There is no public sign-up and no Google Cloud requirement. All document processing, corrections, and verification remain in the local app.

Follow [hosted dashboard setup](hosted-dashboard.md) for Turso, Vercel, `.env.hosted.local` admin commands, and `.env.local` sync settings. If you use existing root-level `data/` and `photo-inbox/` folders, omit `SHIFT_LENS_PROFILE_DIR`; the hosted company ID is not a local folder name.

Once configured, keep the local app running and connected. Confirmed shifts and explicitly verified payroll sync automatically, including subsequent changes, removals, and revoked verification. The local status banner shows pending/synced/error; refresh the website after sync. Legacy payroll must be reviewed and marked verified before it appears online. The dashboard contains confirmed subtotals only, not a guarantee that an entire week is complete.

The private dashboard has **Weeks**, **Hours**, **Employees**, and **Paid hours** views. Choose a week or day/month/year/all-time period and employee, then click **Apply filters**. You can inspect employee rankings, distinct days worked, daily entries, hours history/charts, and verified paid-minute categories. Use **Refresh data** to load the latest sync. Missing paid hours remain unavailable, not zero; weekly paid values are not spread across calendar months. Original documents, clock times, breaks, and review details remain in the local app.

## Business Profiles and Settings

Use one local profile directory for each business. Create it once:

```bash
bun run profile:init profiles/example-team "Example Team"
```

Then start the app with that profile selected:

```bash
SHIFT_LENS_DATA_MODE=local SHIFT_LENS_PROFILE_DIR=profiles/example-team bun run dev:web
```

Each profile has independent `data/` and `photo-inbox/` folders. Stop the app before switching `SHIFT_LENS_PROFILE_DIR`; browser pages do not switch profiles while the server is running.

In **Business settings**, choose the default paid-hours format for new entries and, if your roster uses `CLOSE`, enter the closing time for each relevant weekday. Leave a day blank if the time varies or is unknown. The default for a new profile is **Total only**, with no closing times. To start with the original Ordinary/Sunday/Other format and closing times, add `--preset=restaurant` to `profile:init`. Profiles created before these settings were introduced retain the original defaults.

Settings apply to new payroll entries and future roster extraction proposals. They do not convert saved payroll entries, alter confirmed plans, or affect actual hours.

To isolate an existing business, stop the app and move its two storage folders into one profile directory:

```bash
mkdir -p profiles/current-restaurant
mv data photo-inbox profiles/current-restaurant/
SHIFT_LENS_PROFILE_DIR=profiles/current-restaurant bun run dev
```

## Golden Rules

- The handwritten daily sheet is the source of truth only after human confirmation.
- Roster images are context only. Do not use roster rows as actual worked hours.
- Food notes are ignored.
- Do not guess unreadable start, finish, or break values.
- Rows with missing or uncertain values must stay unconfirmed and must not count in confirmed totals.
- Use integer minutes for all durations.
- The app compares hours only. It does not calculate tax, salary, premiums, overtime, or employment entitlements.

## Normal Workflow

1. Start your local profile and open `http://127.0.0.1:3000/weeks`. Use `bun run dev` with your profile path to start OCR as well.
2. Open `/photos` to inspect all local images before assigning them to weeks.
3. For each photo, read the visible paper title, not the WhatsApp filename.
4. Assign the photo to the week containing that paper date.
5. Open the week dashboard and check missing daily sheets.
6. Open `Actual shifts` and use `Analyze or refresh OCR rows` when local OCR is running.
7. Compare each paper with the rows the app understands and correct extracted rows inline when OCR cannot read a value.
8. Confirm only rows where employee, start, finish, and break are clear.
9. Open **Paid hours**, enter the values from the same Monday–Sunday week, and check them against the source. Resolve ambiguous values in the review queue where applicable.
10. Use **Comparison** after reviewing the actual daily rows and paid values. You can complete this workflow without a roster.

## Browsing Weeks and Sheets

On `/weeks`, switch between **List** and **Calendar**. The list keeps the full weekly overview. The calendar shows one month at a time, with Monday–Sunday rows and a link to each recorded week. Use the arrows or month picker to change months; the selected view and month are kept in the URL for bookmarking and sharing within your local app.

The **Year** view adds a compact, spreadsheet-style overview of all twelve months. Each month contains recorded weeks in date order, their full date ranges, and daily-sheet coverage such as **6/7**. The month header shows complete weeks out of recorded weeks, such as **3/4**; it does not count unrecorded weeks as complete. Cross-month weeks appear once, under the month their Monday falls in. Click a week to open it, or a month heading to open its calendar. Use the year picker, previous/next arrows, or month jump links to navigate.

Each day distinguishes a loaded sheet, a missing sheet in an existing week, or a day with no recorded week. Duplicate photos count as multiple sheets on the same day, not extra covered days. Loaded sheets are not necessarily confirmed hours; the small review count shows rows still needing checking. Days marked **No rows yet** have evidence but still need extraction or manual entry.

Click a loaded day to open its paper with that date selected. Click a missing day to open the week's documents. Each week dashboard also includes a seven-day sheet grid. On smaller screens, scroll the grid horizontally to see all seven days. These views do not edit records or change confirmed totals.

## Monthly and Yearly Hours

Open an employee's history or **Analytics**, then choose **Week**, **Month**, or **Year** above the chart. The chart and table show confirmed worked hours and shift counts for each period. Monthly and yearly totals use each shift's date, so a week crossing a month or year boundary is split correctly. All calculations use integer minutes; uncertain or incomplete shifts stay excluded.

Amber bars and table warnings indicate missing daily sheets in loaded weeks. These are totals from loaded records, not a guarantee of full month/year coverage: unrecorded days or weeks may still be missing. The chart's hour scales adjust automatically and remain fixed on both sides while long histories scroll horizontally.

On an employee’s page, **Hours and missing evidence** brings together:

- **Partial evidence:** Open actual shift reviews and photos linked to this employee. In **Photo inbox**, choose `unknown`, select the employee, and use **Note** to record what is visible and what still needs checking. Leave the date blank if it cannot be verified. These assignments do not create shifts or mark daily sheets as present.
- **Roster dates without confirmed hours:** Reviewed or manually entered roster shifts appear first, with OCR proposals in a separate list. Each date shows whether a daily sheet is assigned. These lists are leads, and they exclude assignments such as standby or stock that have no recorded shift times.
- **Monthly confirmed hours and days:** Expand a month to open each confirmed day and its source sheet when linked.
- **Paid-hours differences:** See confirmed worked subtotals, recorded paid hours, and verification status by source week. A week with no confirmed actual hours has no difference shown; the total is not treated as zero.

Employee photo notes and local review details are not part of the private hosted dashboard.

## Assigning Photos

Use `/photos` as an inbox for local images.

For each photo:

- Use `Week starting` for the Monday of that paper's week.
- Use `Document date` for the date printed on the paper.
- Use `Type` as `daily sheet`, `roster`, or `payslip`.
- Add a note if the date or type is uncertain.
- Click `Save assignment`.

Important: WhatsApp filenames are capture/share timestamps. They are not the sheet date. For example, a file named `WhatsApp Image 2026-07-11...` can contain a `Sunday 28 June` paper.

If the visible title and assigned date disagree, fix the assignment before extracting rows.

Changing a document type removes only unconfirmed OCR proposals and review items created from that document. Confirmed and manually entered records remain in place.

## Organizing Originals

Uploads are placed in `photo-inbox/manual-review/` without pre-sorting them. Files without an assignment stay there for manual handling. After assigning and checking dates, use `Move assigned photos` in `/photos` to move assigned originals into `photo-inbox/organized/<week-start>/` with a date-and-type filename.

- Files are renamed as `<paper-date>--<type>.jpeg`; a numeric suffix prevents collisions.
- Existing document paths, OCR row source references, review items, and evidence-only assignments are relinked automatically.
- Only assigned images are moved. Confirm the Photo inbox has no unassigned files first.

## Daily Sheet Review

The `Actual shifts` page shows the paper on the left and interpreted rows on the right.

Possible messages:

- `No rows have been extracted or entered for this paper yet.` means the photo is assigned but there are no shift rows for it.
- `No matching rows for the current filters.` means rows exist, but the employee/date/status filters hide them.

When entering rows:

- Preserve the raw visible values where possible.
- Use `null`/blank for unreadable fields.
- Mark uncertain rows as needing checking.
- Do not include uncertain rows in confirmed totals.
- Ignore the `Staff food` column.

## Batch Extraction

`Rescan papers and add missing OCR rows` runs the local OCR service for every daily sheet. It refreshes uncertain OCR-only rows and adds missing employees, while preserving confirmed and manually corrected rows. Start it with:

```bash
bun run dev:ocr
```

The batch action only creates rows when OCR can associate them with a known employee. Every generated row is `needs checking`, even if a time is readable. It never confirms rows or adds time to confirmed totals.

Status meanings:

- `without rows`: the paper has not been transcribed yet.
- `with OCR rows ready for verification or refresh`: OCR found review-only values; verify them beside the paper, or run the batch again after improving extraction.
- `confirmed`: a human has checked the row; only confirmed rows contribute to totals.

If the OCR service or PaddleOCR engine is unavailable, no data is changed. Start the service or correct readable existing rows inline. The first OCR run can take longer while it downloads local English models.

## Roster Use

### Roster workspace and batch processing

Open **Rosters** (`/rosters`) for the image inventory and batch progress. **Extract remaining rosters** creates a full profile backup and processes one image at a time. Images already containing proposals or extraction checkpoints are skipped, including vision-assisted transcriptions. Each completed image is checkpointed in the local SQLite profile. Pause after the current image, close the page, or restart the app; resume continues pending items. Failed images remain visible and can be retried without rerunning successful images. Keep the page open while its browser is driving the queue. A separate client can drive the same one-image-at-a-time API; concurrent requests do not duplicate work.

On a week's **Planned shifts** page, the original image and proposals are side by side on desktop and stacked on mobile. Select an image, zoom it, and filter by employee. The employee filter remains selected when switching weeks. Image selection also scopes the proposal list so competing roster versions are not silently combined.

**Match printed employee names** appears for unresolved labels. Explicitly link a label to an existing person or create a new employee; no identity is guessed. The alias and its audit are stored locally, and the selected image is re-extracted. Conflicting aliases are rejected rather than overwritten. Other already-processed images may need re-extraction to pick up a newly linked name. Original printed labels remain in the source and extraction checkpoints.

Open a week's **Planned shifts** tab to see its roster images, planned shift proposals, and **Planned vs confirmed hours**. The existing `/weeks/<weekId>/roster` address is unchanged.

The comparison shows reviewed planned and confirmed actual subtotals separately. Its difference is **confirmed actual minus reviewed planned**, calculated in integer minutes and displayed as hours/minutes. Only matching employee/day groups with complete reviewed values are comparable; it never subtracts unrelated weekly subtotals. Missing actual records remain unavailable, not zero. Unknown breaks, unreviewed proposals, manual-time assignments, duplicate slots and competing roster versions prevent that day's comparison. These views do not change actual or payroll data. Roster-only weeks can contain more planned information than the actual papers.

Roster pages help answer questions like:

- Which daily sheets might be missing?
- Which employee names might appear on a sheet?
- Does a paper look like it belongs near this week?

Roster rows must not overwrite actual handwritten values. If a roster suggests someone was scheduled but the actual sheet is missing or unclear, keep that as context and request/inspect the actual paper.

Use `Extract roster proposals` on the Roster page when local OCR is running. It creates review-required estimated shifts only; it never adds actual hours or changes the payroll comparison. Check each proposed employee, date, start, finish, and break before confirming it.

- `CLOSE` uses the weekday closing time in **Business settings** and is shown as a proposal. If that day has no configured time, the finish stays unknown and the roster image lists the incomplete cell for manual transcription.
- Roster extraction preserves raw employee labels and complete cell readings. Missing weekday labels may be reconstructed only from a consistent grid with at least four recognised weekday anchors; inferred columns are flagged.
- Abbreviated AM/PM readings remain proposals. Morning `7.30–4` is proposed as `07:30–16:00`, while an ambiguous `7.30–8` finish remains unresolved rather than silently becoming a half-hour shift.
- OCR breaks remain unknown, not assumed zero. A proposal can show a gross duration before breaks, but cannot enter reviewed planned comparisons until you enter a break or explicitly confirm zero. Start and finish can also be corrected before confirmation; the raw reading and review audit are retained.
- Incomplete cells and unmatched employee labels are listed as warnings on the roster image. Do not assume the proposal list includes every printed shift.
- A failed/empty extraction leaves existing planned rows unchanged. Refreshing preserves reviewed/manual entries and edits made while OCR is running.
- A split shift becomes separate proposals. The gap is an unpaid split-shift break.
- `SB` and office assignments are listed as manual-time assignments and are excluded from estimated hours.
- `stock` is also a manual-time assignment. It has no inferred duration: enter a roster estimate manually only when the time is known for that specific date. For example, enter 4 hours 30 minutes only after confirming that Sunday's stock shift is 4 hours 30 minutes.
- Refreshing roster OCR replaces prior unconfirmed proposals from that roster image while preserving confirmed and manually entered estimates.

## Shift Insights and WhatsApp Requests

Open **Shift insights** (`/insights`) and choose confirmed actual or reviewed planned records. They are never blended. Filter all time, a selected month, or the trailing three months. Unreviewed rows and unknown breaks do not enter reviewed statistics.

- Coworker rankings count calendar days with clock overlap, not merely the same date on two rows. Clock-overlap minutes are before breaks: their timing is unknown, so these are not exact shared worked hours. Split shifts, duplicate evidence and overnight calendar boundaries are handled deterministically.
- Click any coworker or employee-pattern column header to sort; click again to reverse. Morning, afternoon and evening/night counts have separate sortable columns. Counts and durations sort numerically, and unknown dates stay last.
- Start-time patterns classify 05:00–11:59 as morning, 12:00–15:59 as afternoon, and other starts as evening/night; overnight is an additional flag.
- Daily staffing counts distinct recorded people and peak clock overlap, not a guaranteed complete headcount. The weekday filter can isolate Saturdays. Averages use observed dates only; missing dates are not treated as zero.
- Employee history shows first/last reviewed evidence. It does not infer employment dates, availability or that somebody quit.
- Possible next-week shifts are historical patterns only. Rates use the person's observed weeks, so a newer person is not penalised for dates before their records began. At least three observed weeks and three occurrences are required. Stale records (over 28 days old) produce no current prediction. No forecast is written into a roster, actual shifts or confirmed totals.

The **Missing sheets — WhatsApp text** section generates editable requests for absent daily actual-hours papers in loaded weeks, through yesterday. Filter the request to one week if needed. Unknown/unloaded weeks are not guessed; roster images do not substitute for daily papers. An uploaded paper counts as present even if its hours are not yet confirmed. Review closed days and undated papers before sending. Long requests are split into shorter messages. Copy individual drafts or download a text file; the app never sends a WhatsApp message automatically and includes no employee names, hours or payroll values.

## Entering and Reviewing Paid Hours

Open a week's **Paid hours** page. Use the payslip or payroll report for that same Monday–Sunday week. If payroll reports multiple weeks together, use a weekly breakdown from the source; ShiftLens does not allocate a longer pay period across weeks.

- **Total only:** Enter the reported total in whole minutes, for example `450` for 7 hours 30 minutes. Enter `0` only when the source reports zero. The comparison leaves the paid categories unavailable and compares totals even on weeks with Sunday work.
- **Ordinary, Sunday and Other:** Enter each category and, if printed, the displayed total. The displayed total takes precedence; otherwise, ShiftLens adds the categories. Matching totals with different Sunday minutes still require review.
- Check the verification box and save after confirming the values against the source. With hosted sync set up, only verified paid values are published.

Check the source notation before converting. If `24.08` is decimal hours, it rounds to `1445` minutes; `24:08` in hours and minutes is `1448` minutes. The existing payslip OCR parser uses Sage-style labels and layout assumptions; use manual entry for other formats or unclear readings.

## Duplicates

The photo inbox lists exact duplicate groups by file hash.

Only one copy should usually be assigned as the daily-sheet document for a date. Record exact duplicate or alternate copies as evidence-only assignments so they remain visible without producing duplicate OCR rows.

## Missing Weeks

If photos belong to other weeks, create or use a separate week shell instead of adding them to the current week.

A week shell can contain documents with no extracted rows. That is valid. It means the papers are grouped by date and ready for later manual extraction/review.

## Verification Before Comparing

Before trusting a weekly comparison, check:

- All expected daily sheets for the week are present or intentionally missing.
- Each assigned paper date matches the visible paper title.
- Each daily sheet has extracted or manually entered rows.
- Uncertain rows are still excluded.
- Payroll ambiguous values are resolved or still marked for review.
- Roster has not been used as actual worked time.

## Developer Checks

Run these after changing code or local metadata behavior:

```bash
bun run typecheck
bun run build
bun run lint
bun run test:e2e
```

Lint currently warns about local preview `<img>` elements. These previews are intentional for local files.
