/**
 * `nahj unirate import <file.json> [--dry-run]`
 *
 * unirate is captured by hand, like Banner, and imported as a dated file.
 * Nothing here logs in or fetches anything.
 *
 * The capture states its own scrape time, and that is what every rating row
 * is stamped with rather than the moment the import happened. Re-importing
 * the same file replaces the rows it wrote before instead of appending a
 * second observation of the same reading, so `instructor_rating` stays a
 * history of the site changing rather than a history of me running a
 * command.
 */
import {
  parseUnirateCapture,
  UNIRATE_SAME_PERSON,
  unirateScrapeToCapture,
  type UnirateCapture,
} from "@nahj/core";
import {
  connect,
  finishRun,
  importUnirate,
  putSnapshot,
  startRun,
  type SourceKindValue,
} from "@nahj/db";
import { readFile, stat } from "node:fs/promises";

const SOURCE: SourceKindValue = "unirate";

// The university the first capture named, so a later capture lands in the same
// snapshot series instead of starting a second one.
const UNIVERSITY = "جامعة الإمام محمد بن سعود الإسلامية";

const USAGE = "nahj unirate import <file.json> [--captured <date>] [--university <name>] [--dry-run]";

function parseArgs(argv: readonly string[]): {
  file: string;
  dryRun: boolean;
  captured: string | null;
  university: string;
} {
  const flag = (name: string): string | null => {
    const at = argv.indexOf(name);
    return at < 0 ? null : (argv[at + 1] ?? null);
  };
  const values = new Set([flag("--captured"), flag("--university")]);
  const file = argv.find((arg) => !arg.startsWith("--") && !values.has(arg));
  if (!file) throw new Error(`usage: ${USAGE}`);
  return {
    file,
    dryRun: argv.includes("--dry-run"),
    captured: flag("--captured"),
    university: flag("--university") ?? UNIVERSITY,
  };
}

function report(capture: UnirateCapture): void {
  const rated = capture.instructors.filter((person) => person.scorePercent !== null).length;
  console.log(`  ${capture.instructors.length} instructors, ${rated} with a rating`);
  console.log(
    `  ${capture.instructors.length - rated} carry no rating, stored as no score rather than as zero`,
  );
  if (capture.rejected.length > 0) {
    console.log(`  ${capture.rejected.length} entries are not people:`);
    for (const rejection of capture.rejected) {
      console.log(`    ${JSON.stringify(rejection.name)}  ${rejection.reason}`);
    }
  }
  if (capture.collisions.length > 0) {
    const merged = capture.collisions.reduce((total, c) => total + c.merged.length, 0);
    const queued = capture.collisions.reduce((total, c) => total + c.queued.length, 0);
    console.log(
      `  ${capture.collisions.length} names are held by more than one profile: ` +
        `${merged} merged as the same person, ${queued} left for review`,
    );
    for (const collision of capture.collisions) {
      for (const profile of collision.merged) {
        console.log(`    merged  ${profile.nameAr} (${profile.department ?? "no department"})`);
      }
      for (const profile of collision.queued) {
        console.log(`    review  ${profile.nameAr} (${profile.department ?? "no department"})`);
      }
    }
  }
  // A ruling that stops applying is worth knowing about: the profile left
  // unirate, or its key changed, and the person may need ruling on afresh.
  for (const unused of capture.unusedRulings) {
    console.error(
      `  ! ruling on ${unused.ruling.name} (${unused.ruling.externalId} is ${unused.ruling.sameAs}) ` +
        `not applied: ${unused.reason}`,
    );
  }
}

export async function unirateImport(argv: readonly string[]): Promise<void> {
  const { file, dryRun, captured, university } = parseArgs(argv);
  const raw: unknown = JSON.parse(await readFile(file, "utf8"));

  // The newer scraper writes a bare array and no capture time. The time is the
  // file's own date unless --captured says otherwise, and the report says which.
  const scraped = Array.isArray(raw);
  let capturedFrom = "the capture";
  let payload: unknown = raw;
  if (scraped) {
    const scrapedAt = captured !== null ? new Date(captured) : (await stat(file)).mtime;
    if (Number.isNaN(scrapedAt.getTime())) throw new Error(`--captured is not a date: ${JSON.stringify(captured)}`);
    capturedFrom = captured !== null ? "--captured" : "the file's own date";
    payload = unirateScrapeToCapture(raw, { university, scrapedAt });
  }
  const capture = parseUnirateCapture(payload, UNIRATE_SAME_PERSON);

  console.log(`\n${file}`);
  console.log(
    `  ${capture.university}, captured ${capture.scrapedAt?.toISOString() ?? "at an unstated time"}` +
      `${scraped ? ` (from ${capturedFrom})` : ""}`,
  );
  report(capture);

  if (dryRun) {
    console.log("\n--dry-run: nothing written.");
    return;
  }

  const { db, close } = connect();
  const runId = await startRun(db, SOURCE, "manual");
  try {
    const snapshot = await putSnapshot(db, {
      runId,
      source: SOURCE,
      key: `unirate:capture:${capture.university}`,
      url: null,
      payload: raw,
      ...(scraped && capture.scrapedAt ? { fetchedAt: capture.scrapedAt } : {}),
    });

    const result = await importUnirate(db, capture, SOURCE);

    await finishRun(db, runId, "ok", {
      file,
      instructors: result.instructors,
      ratings: result.ratings,
      unrated: result.unrated,
      queued_for_review: result.queued,
      merged_duplicates: result.merged,
      rejected: capture.rejected.length,
      snapshot_written: snapshot.inserted,
    });

    console.log(
      `\nwrote ${result.instructors} instructors, ${result.aliases} aliases, ` +
        `${result.ratings + result.unrated} rating rows (${result.unrated} of them unrated)`,
    );
    console.log(
      `  ${result.merged} duplicate profiles merged with their ratings, ` +
        `${result.queued} aliases unconfirmed and waiting on a human`,
    );
    console.log(`  snapshot ${snapshot.inserted ? "written" : "unchanged"}`);
    console.log("\n  no college was written: the capture carries a department and no college.");
  } catch (error) {
    await finishRun(db, runId, "failed", { file }, String(error));
    throw error;
  } finally {
    await close();
  }
}
