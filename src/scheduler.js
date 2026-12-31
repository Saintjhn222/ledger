const ledger = require("./ledger");
const { ApiError } = require("./validation");

function present(row) {
  return { ...row, amount: row.amount.toString(), currency: "UGX" };
}

function requireOwner(row, userId) {
  if (!row || row.ownerId !== userId) throw new ApiError(403, "FORBIDDEN", "Request denied.");
}

function createSchedule(prisma, input, userId) {
  const { senderId, receiverId, amount, cadence, startAt, endAt } = input;
  return prisma.$transaction(async tx => {
    await ledger.customer(tx, senderId, userId);
    await ledger.assignedCustomer(tx, receiverId);
    // Leave status and ID to PostgreSQL, outside the runtime INSERT grant.
    const [row] = await tx.$queryRaw`
      INSERT INTO public.schedules
        ("ownerId","senderId","receiverId",amount,cadence,"startAt","endAt","nextDueAt")
      SELECT ${userId}::uuid, ${senderId}::uuid, ${receiverId}::uuid, ${amount}::bigint,
        ${cadence}::public."ScheduleCadence", ${startAt.toISOString()}::timestamptz,
        ${endAt?.toISOString() ?? null}::timestamptz, ${startAt.toISOString()}::timestamptz
      WHERE ${startAt.toISOString()}::timestamptz > clock_timestamp() RETURNING *`;
    if (!row) throw new ApiError(422, "INVALID_START", "Start must be in the future.");
    return present(row);
  });
}

async function listSchedules(prisma, userId) {
  const rows = await prisma.schedule.findMany({ where: { ownerId: userId }, orderBy: { id: "asc" } });
  return rows.map(present);
}

async function inspectSchedule(prisma, id, userId) {
  const row = await prisma.schedule.findUnique({
    where: { id, ownerId: userId },
    include: { occurrences: {
      orderBy: { dueAt: "desc" },
      include: { attempts: { orderBy: { attemptNo: "asc" } } },
    } },
  });
  requireOwner(row, userId);
  // A skipped occurrence can retain its last claim timestamp for the
  // rollback auditor. It has no future retry to display.
  for (const occurrence of row.occurrences) {
    if (occurrence.status === "FAILED") occurrence.nextAttemptAt = null;
  }
  return present(row);
}

function changeSchedule(prisma, id, userId, action) {
  return prisma.$transaction(async tx => {
    const [row] = await tx.$queryRaw`
      SELECT * FROM public.schedules WHERE id = ${id}::uuid AND "ownerId" = ${userId}::uuid FOR UPDATE`;
    requireOwner(row, userId);
    if (!["ACTIVE", "PAUSED"].includes(row.status) ||
        (action === "pause" && row.status !== "ACTIVE") ||
        (action === "resume" && row.status !== "PAUSED")) {
      throw new ApiError(409, "INVALID_TRANSITION", "Schedule cannot perform that action.");
    }
    let nextDueAt = row.nextDueAt;
    let status = "PAUSED";
    if (action === "cancel") {
      status = "CANCELLED";
      nextDueAt = null;
    } else if (action === "resume") {
      // Read the database clock after waiting for the worker's schedule lock.
      const [{ now }] = await tx.$queryRaw`SELECT clock_timestamp() AS now`;
      if (nextDueAt <= now) {
        const day = 86400000;
        const next = new Date(nextDueAt.getTime() + (Math.floor((now - nextDueAt) / day) + 1) * day);
        nextDueAt = row.cadence === "DAILY" && next <= row.endAt ? next : null;
      }
      status = nextDueAt ? "ACTIVE" : "COMPLETED";
    }
    if (nextDueAt !== row.nextDueAt) {
      await tx.occurrence.updateMany({
        where: { scheduleId: id, status: { in: ["PENDING", "RETRY"] } },
        // Preserve the claim timestamp until a concurrent aborted posting
        // can verify its identity. FAILED rows are excluded from polling.
        data: { status: "FAILED" },
      });
    }
    return present(await tx.schedule.update({ where: { id }, data: { status, nextDueAt } }));
  });
}

module.exports = { createSchedule, listSchedules, inspectSchedule, changeSchedule };
