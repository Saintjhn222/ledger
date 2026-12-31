const { verifyTarget } = require("./target");
const { ApiError, MAX_UGX, malformed } = require("./validation");
const { requireCustomerAccount } = require("./auth");

const EQUITY_ID = "00000000-0000-4000-8000-000000000001";
const readCommitted = { isolationLevel: "ReadCommitted" };

async function equityRow(db) {
  const rows = await db.account.findMany({
    where: { OR: [{ kind: "OPENING_EQUITY" }, { id: EQUITY_ID }] },
    take: 2,
  });
  if (rows.length > 1 || (rows.length === 1 &&
      (rows[0].kind !== "OPENING_EQUITY" || rows[0].balance !== null))) {
    throw new Error("Ambiguous opening equity or conflicting reserved ID");
  }
  return rows[0];
}

async function requireEquity(db) {
  const equity = await equityRow(db);
  if (!equity) throw new Error("Opening equity has not been initialized");
  return equity;
}

async function bootstrapEquity(prisma, pins) {
  return prisma.$transaction(async (tx) => {
    await verifyTarget(tx, pins);
    // Serialize cooperating bootstraps. The next statement sees the winner's
    // committed account at READ COMMITTED even if the lock had to wait.
    await tx.$queryRaw`SELECT pg_catalog.pg_advisory_xact_lock(171823, 1)::text`;
    const existing = await equityRow(tx);
    if (existing) return existing;
    return tx.account.create({
      data: { id: EQUITY_ID, name: "Opening Equity", kind: "OPENING_EQUITY", balance: null },
    });
  }, readCommitted);
}

async function postEntries(tx, transactionId, debitId, creditId, amount) {
  await tx.ledgerEntry.createMany({ data: [
    { transactionId, accountId: debitId, side: "DEBIT", amount },
    { transactionId, accountId: creditId, side: "CREDIT", amount },
  ] });
}

function createAccount(prisma, { name, balance }, userId) {
  return prisma.$transaction(async (tx) => {
    const equity = await requireEquity(tx);
    const customer = await tx.account.create({ data: { name, kind: "CUSTOMER", balance } });
    requireCustomerAccount(customer);
    await tx.accountOwner.create({
      data: { accountId: customer.id, userId }, select: { accountId: true },
    });
    if (balance > 0n) {
      const opening = await tx.ledgerTransaction.create({
        data: { kind: "OPENING_BALANCE", senderId: null, receiverId: customer.id,
          amount: balance, idempotencyKey: null },
      });
      await postEntries(tx, opening.id, equity.id, customer.id, balance);
    }
    return customer;
  }, readCommitted);
}

function unavailable() {
  throw new ApiError(404, "ACCOUNT_NOT_FOUND", "Customer account not found.");
}

function forbidden() {
  throw new ApiError(403, "FORBIDDEN", "Request denied.");
}

async function assignedCustomer(prisma, id) {
  const row = await prisma.account.findUnique({
    where: { id },
    select: { id: true, balance: true, kind: true, ownership: { select: { userId: true } } },
  });
  if (!row) unavailable();
  requireCustomerAccount(row);
  if (!row.ownership) forbidden();
  return row;
}

async function customer(prisma, id, userId) {
  const row = await assignedCustomer(prisma, id);
  if (row.ownership.userId !== userId) forbidden();
  return row;
}

async function authorizeTransfer(db, input, userId) {
  await customer(db, input.senderId, userId);
  await assignedCustomer(db, input.receiverId);
}

async function replay(db, input) {
  const row = await db.ledgerTransaction.findUnique({
    where: { idempotencyKey: input.idempotencyKey },
  });
  if (row && (row.senderId !== input.senderId || row.receiverId !== input.receiverId ||
      row.amount !== input.amount)) {
    throw new ApiError(409, "IDEMPOTENCY_CONFLICT", "Key already used for another transfer.");
  }
  return row;
}

class LostKeyRace extends Error {}

async function postTransfer(tx, input, userId) {
  const { senderId, receiverId, amount, idempotencyKey } = input;
  // The runtime role cannot change or delete an existing ownership link.
  await authorizeTransfer(tx, input, userId);
  const original = await replay(tx, input);
  if (original) return original;

  const accounts = await tx.$queryRaw`
    SELECT id, balance FROM public.accounts
    WHERE id IN (${senderId}::uuid, ${receiverId}::uuid) AND kind = 'CUSTOMER'
    ORDER BY id FOR UPDATE`;
  const committedWhileWaiting = await replay(tx, input);
  if (committedWhileWaiting) return committedWhileWaiting;
  const sender = accounts.find((row) => row.id === senderId);
  const receiver = accounts.find((row) => row.id === receiverId);
  if (!sender || !receiver) unavailable();
  if (sender.balance < amount) {
    throw new ApiError(409, "INSUFFICIENT_FUNDS", "Insufficient funds.");
  }
  if (receiver.balance + amount > MAX_UGX) {
    throw new ApiError(422, "BALANCE_OVERFLOW", "Receiver balance would exceed the UGX limit.");
  }
  await tx.account.update({ where: { id: senderId }, data: { balance: sender.balance - amount } });
  await tx.account.update({ where: { id: receiverId }, data: { balance: receiver.balance + amount } });

  // Disjoint account pairs can still race for the same key. Handle only that
  // exact unique constraint and roll back both balance changes before replay.
  const [receipt] = await tx.$queryRaw`
    INSERT INTO public.ledger_transactions (kind, "senderId", "receiverId", amount, "idempotencyKey")
    VALUES ('TRANSFER', ${senderId}::uuid, ${receiverId}::uuid, ${amount}, ${idempotencyKey})
    ON CONFLICT ("idempotencyKey") DO NOTHING
    RETURNING id, "senderId", "receiverId", amount, "createdAt"`;
  if (!receipt) throw new LostKeyRace();
  await postEntries(tx, receipt.id, senderId, receiverId, amount);
  return receipt;
}

function retryable(error) {
  const state = error.meta?.driverAdapterError?.cause?.originalCode ?? error.meta?.code ?? error.code;
  return error.code === "P2034" || state === "40001" || state === "40P01";
}

async function transfer(prisma, input, userId) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await prisma.$transaction((tx) => postTransfer(tx, input, userId), readCommitted);
    } catch (error) {
      if (error instanceof LostKeyRace) {
        await authorizeTransfer(prisma, input, userId);
        const winner = await replay(prisma, input);
        if (winner) return winner;
        throw error;
      }
      if (attempt >= 3 || !retryable(error)) throw error;
    }
  }
}

async function history(prisma, accountId, { limit, cursor }, userId) {
  await customer(prisma, accountId, userId);
  if (cursor) {
    const anchor = await prisma.ledgerTransaction.findFirst({
      where: { id: cursor, OR: [{ senderId: accountId }, { receiverId: accountId }] },
      select: { id: true },
    });
    if (!anchor) malformed();
  }
  // Resolve the anchor inside PostgreSQL to retain all six fractional digits.
  const rows = await prisma.$queryRaw`
    SELECT id, kind::text, "senderId", "receiverId", amount, "createdAt"
      FROM public.ledger_transactions
     WHERE ("senderId" = ${accountId}::uuid OR "receiverId" = ${accountId}::uuid)
       AND (${cursor}::uuid IS NULL OR ("createdAt", id) < (
         SELECT "createdAt", id FROM public.ledger_transactions WHERE id = ${cursor}::uuid
       ))
     ORDER BY "createdAt" DESC, id DESC LIMIT ${limit + 1}`;
  return { rows: rows.slice(0, limit), nextCursor: rows.length > limit ? rows[limit - 1].id : null };
}

async function reconcile(prisma) {
  // A single statement gives both totals the same snapshot. SUM(bigint)
  // returns numeric in PostgreSQL, so accumulated totals cannot overflow int8.
  const [result] = await prisma.$queryRaw`
    WITH balances AS (
      SELECT a.id FROM public.accounts a
      LEFT JOIN public.ledger_entries e ON a.id = e."accountId"
      WHERE a.kind = 'CUSTOMER'
      GROUP BY a.id
      HAVING a.balance <> COALESCE(SUM(CASE e.side WHEN 'CREDIT' THEN e.amount ELSE -e.amount END), 0)
    ), invalid AS (
      SELECT t.id FROM public.ledger_transactions t
      LEFT JOIN public.ledger_entries e ON e."transactionId" = t.id
      LEFT JOIN public.accounts a ON a.id = e."accountId"
      GROUP BY t.id
      HAVING count(e."transactionId") <> 2
        OR count(*) FILTER (WHERE e.side = 'CREDIT' AND e.amount = t.amount
          AND a.id = t."receiverId" AND a.kind = 'CUSTOMER') <> 1
        OR count(*) FILTER (WHERE e.side = 'DEBIT' AND e.amount = t.amount AND (
          (t.kind = 'TRANSFER' AND a.id = t."senderId" AND a.kind = 'CUSTOMER')
          OR (t.kind = 'OPENING_BALANCE' AND a.kind = 'OPENING_EQUITY'))) <> 1
    )
    SELECT (SELECT count(*)::text FROM balances) AS "balanceMismatches",
           (SELECT count(*)::text FROM invalid) AS "invalidTransactions"`;
  return { ok: result.balanceMismatches === "0" && result.invalidTransactions === "0", ...result };
}

module.exports = { bootstrapEquity, requireEquity, createAccount, customer, transfer,
  history, reconcile, retryable, assignedCustomer, authorizeTransfer, postTransfer };
