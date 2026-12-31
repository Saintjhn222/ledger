const { randomUUID } = require("node:crypto");
const { setTimeout: sleep } = require("node:timers/promises");
const { developmentClient, verifyTarget } = require("./target");
const { ApiError } = require("./validation");
const ledger = require("./ledger");

const backoff = [5, 30, 120];
const transient = new Set([
  "P1001", "P1002", "P1008", "P1017", "P2024", "P2028",
  "55P03", "57014", "57P01", "08006", "08001", "ECONNRESET", "ETIMEDOUT",
]);

function classifyFailure(error, attemptNo) {
  const state = error.meta?.driverAdapterError?.cause?.originalCode ?? error.meta?.code;
  const temporary = ledger.retryable(error) || transient.has(error.code) || transient.has(state);
  const delaySeconds = temporary ? backoff[attemptNo - 1] ?? null : null;
  const errorCode = temporary ? "TEMPORARILY_UNAVAILABLE" :
    error instanceof ApiError ? error.code : "TRANSFER_FAILED";
  return { outcome: delaySeconds ? "RETRY" : "FAILED", delaySeconds, errorCode };
}

// A short durable claim prevents another worker racing into the gap between
// a rolled-back transfer and its failure log. A crashed worker loses its claim
// after 30 seconds. Keep timestamps as text to preserve PostgreSQL microseconds.
async function claim(tx) {
  const [schedule] = await tx.$queryRaw`
    SELECT s.id, s."nextDueAt"::text AS "dueAt"
      FROM public.schedules s
     WHERE s.status = 'ACTIVE' AND s."nextDueAt" <= now()
       AND NOT EXISTS (
         SELECT 1 FROM public.occurrences o
          WHERE o."scheduleId" = s.id AND o."dueAt" = s."nextDueAt"
            AND (o.status NOT IN ('PENDING','RETRY') OR o."attemptCount" >= 4
                 OR o."nextAttemptAt" > now()))
     ORDER BY s."nextDueAt", s.id LIMIT 1 FOR UPDATE OF s SKIP LOCKED`;
  if (!schedule) return null;
  const id = randomUUID();
  await tx.$executeRaw`
    INSERT INTO public.occurrences (id, "scheduleId", "dueAt", "idempotencyKey")
    VALUES (${id}::uuid, ${schedule.id}::uuid, ${schedule.dueAt}::timestamptz, ${"scheduler:" + id})
    ON CONFLICT ("scheduleId", "dueAt") DO NOTHING`;
  const [row] = await tx.$queryRaw`
    SELECT id, "attemptCount" FROM public.occurrences
     WHERE "scheduleId" = ${schedule.id}::uuid AND "dueAt" = ${schedule.dueAt}::timestamptz
       AND status IN ('PENDING','RETRY') AND "attemptCount" < 4
       AND ("nextAttemptAt" IS NULL OR "nextAttemptAt" <= now())
     FOR UPDATE SKIP LOCKED`;
  if (!row) return null;
  const [{ lease }] = await tx.$queryRaw`
    UPDATE public.occurrences SET "nextAttemptAt" = now() + INTERVAL '30 seconds'
     WHERE id = ${row.id}::uuid RETURNING "nextAttemptAt"::text AS lease`;
  return { scheduleId: schedule.id, dueAt: schedule.dueAt, occurrenceId: row.id,
    attemptNo: row.attemptCount + 1, lease };
}

// Commands and workers lock schedules first. Recheck the claim after waiting
// so a late worker cannot overwrite a cancellation, new claim or committed debit.
async function lockClaim(tx, job) {
  const [schedule] = await tx.$queryRaw`
    SELECT id, "senderId", "receiverId", "ownerId", amount FROM public.schedules
     WHERE id = ${job.scheduleId}::uuid AND status = 'ACTIVE'
       AND "nextDueAt" = ${job.dueAt}::timestamptz AND "nextDueAt" <= now()
     FOR UPDATE`;
  if (!schedule) return null;
  const [row] = await tx.$queryRaw`
    SELECT id, "idempotencyKey" FROM public.occurrences
     WHERE id = ${job.occurrenceId}::uuid AND "scheduleId" = ${schedule.id}::uuid
       AND "dueAt" = ${job.dueAt}::timestamptz AND status IN ('PENDING','RETRY')
       AND "attemptCount" = ${job.attemptNo - 1}::int
       AND "nextAttemptAt" = ${job.lease}::timestamptz AND "nextAttemptAt" > clock_timestamp()
     FOR UPDATE`;
  return row ? { ...schedule, idempotencyKey: row.idempotencyKey } : null;
}

async function record(tx, job, { outcome, delaySeconds = null, errorCode = null, transactionId = null }, advance = true) {
  await tx.$executeRaw`
    INSERT INTO public.attempts ("occurrenceId", "attemptNo", outcome, "errorCode")
    VALUES (${job.occurrenceId}::uuid, ${job.attemptNo}::int, ${outcome}::public."OccurrenceStatus", ${errorCode})`;
  await tx.$executeRaw`
    UPDATE public.occurrences
       SET status = ${outcome}::public."OccurrenceStatus", "attemptCount" = ${job.attemptNo}::int,
           "transactionId" = ${transactionId}::uuid,
           "nextAttemptAt" = now() + ${delaySeconds}::int * INTERVAL '1 second'
     WHERE id = ${job.occurrenceId}::uuid`;
  if (!advance || outcome === "RETRY") return;
  // DAILY is a fixed UTC interval, independent of the server's DST rules.
  await tx.$executeRaw`
    UPDATE public.schedules
       SET ("nextDueAt", status) = (
         SELECT next_due, CASE WHEN next_due IS NULL THEN 'COMPLETED' ELSE 'ACTIVE' END::public."ScheduleStatus"
         FROM (SELECT CASE WHEN cadence = 'DAILY' AND "nextDueAt" + INTERVAL '24 hours' <= "endAt"
                           THEN "nextDueAt" + INTERVAL '24 hours' END AS next_due) d)
     WHERE id = ${job.scheduleId}::uuid`;
}

// A lifecycle command can win the lock after rollback. Audit that attempt
// without advancing the user's schedule. Expiry alone does not supersede a
// claim: a new worker must have replaced its exact timestamp.
async function recordFailure(tx, job, error) {
  const [schedule] = await tx.$queryRaw`
    SELECT id, (status = 'ACTIVE' AND "nextDueAt" = ${job.dueAt}::timestamptz) AS current_due
      FROM public.schedules WHERE id = ${job.scheduleId}::uuid FOR UPDATE`;
  if (!schedule) return;
  const [row] = await tx.$queryRaw`
    SELECT id FROM public.occurrences
     WHERE id = ${job.occurrenceId}::uuid AND "scheduleId" = ${job.scheduleId}::uuid
       AND "dueAt" = ${job.dueAt}::timestamptz AND "transactionId" IS NULL
       AND "attemptCount" = ${job.attemptNo - 1}::int
       AND "nextAttemptAt" = ${job.lease}::timestamptz
       AND (status IN ('PENDING','RETRY') OR (status = 'FAILED' AND NOT ${schedule.current_due}::boolean))
     FOR UPDATE`;
  if (!row) return;
  const failure = classifyFailure(error, job.attemptNo);
  if (!schedule.current_due) {
    await record(tx, job, { outcome: "FAILED", errorCode: failure.errorCode }, false);
    return;
  }
  await record(tx, job, failure);
}

async function processOne(prisma) {
  const job = await prisma.$transaction(claim);
  if (!job) return false;
  let postingStarted = false;
  try {
    await prisma.$transaction(async (tx) => {
      const payment = await lockClaim(tx, job);
      if (!payment) return;
      // postTransfer verifies both account assignments and sender ownership
      // before replay, then locks accounts by ID before changing balances.
      postingStarted = true;
      const receipt = await ledger.postTransfer(tx, payment, payment.ownerId);
      await record(tx, job, { outcome: "SUCCEEDED", transactionId: receipt.id });
    });
  } catch (error) {
    // Prisma has finished the previous transaction. Recheck even after an
    // ambiguous commit result: a completed occurrence must never be retried.
    if (!postingStarted) throw error;
    await prisma.$transaction(tx => recordFailure(tx, job, error));
  }
  return true;
}

function workerSettings(env = process.env) {
  function positive(value, max) {
    if (!/^[1-9]\d*$/.test(value) || Number(value) > max) throw new Error("Invalid worker settings");
    return Number(value);
  }
  return { pollMs: positive(env.SCHEDULER_POLL_MS ?? "1000", 2147483647),
    batchSize: positive(env.SCHEDULER_BATCH_SIZE ?? "10", Number.MAX_SAFE_INTEGER) };
}

async function runBatch(prisma, batchSize, signal) {
  let count = 0;
  while (!signal?.aborted && count < batchSize && await processOne(prisma)) count++;
  return count;
}

async function runWorker(prisma, settings, signal) {
  while (!signal.aborted) {
    try {
      await runBatch(prisma, settings.batchSize, signal);
    } catch {
      console.error("Scheduler poll failed. Retrying on the next poll.");
    }
    try {
      await sleep(settings.pollMs, undefined, { signal });
    } catch (error) {
      if (error.name !== "AbortError") throw error;
    }
  }
}

async function start() {
  const controller = new AbortController();
  const stop = () => controller.abort();
  const prisma = developmentClient();
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    const settings = workerSettings();
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      await verifyTarget(tx);
    });
    await runWorker(prisma, settings, controller.signal);
  } finally {
    await prisma.$disconnect();
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}

if (require.main === module) {
  start().catch(() => {
    console.error("Scheduler stopped. Check configuration and database identity.");
    process.exitCode = 1;
  });
}

module.exports = { processOne, runBatch, classifyFailure, workerSettings, runWorker };
