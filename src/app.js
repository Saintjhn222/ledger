const express = require("express");
const ledger = require("./ledger");
const scheduler = require("./scheduler");
const { scheduleInput } = require("./validation");
const { authRouter } = require("./auth");
const { ApiError, accountInput, transferInput, uuid, page, malformed } = require("./validation");

function receipt(row) {
  return {
    transactionId: row.id,
    senderId: row.senderId,
    receiverId: row.receiverId,
    amount: row.amount.toString(),
    currency: "UGX",
    createdAt: row.createdAt,
  };
}

function publicError(error) {
  if (error instanceof ApiError) return error;
  if (error.status >= 400 && error.status < 500) {
    return new ApiError(400, "INVALID_REQUEST", "Invalid request.");
  }
  if (ledger.retryable(error) ||
      ["P1001", "P1002", "P1008", "P1017", "P2024", "P2028"].includes(error.code)) {
    return new ApiError(503, "TEMPORARILY_UNAVAILABLE", "Ledger temporarily unavailable.");
  }
  return new ApiError(500, "INTERNAL_ERROR", "The ledger operation failed.");
}

function createApp({ prisma }) {
  const app = express();
  app.disable("x-powered-by");
  const { router, protectedRoute } = authRouter(prisma);
  app.use(router);

  app.post("/schedules", protectedRoute, async (req, res) => {
    res.status(201).json(await scheduler.createSchedule(prisma, scheduleInput(req.body), req.userId));
  });
  app.get("/schedules", protectedRoute, async (req, res) => {
    res.json({ schedules: await scheduler.listSchedules(prisma, req.userId) });
  });
  app.get("/schedules/:id", protectedRoute, async (req, res) => {
    res.json(await scheduler.inspectSchedule(prisma, uuid(req.params.id), req.userId));
  });
  for (const action of ["pause", "resume", "cancel"]) {
    app.post("/schedules/:id/" + action, protectedRoute, async (req, res) => {
      if (req.body !== undefined && (Array.isArray(req.body) || Object.keys(req.body).length)) malformed();
      res.json(await scheduler.changeSchedule(prisma, uuid(req.params.id), req.userId, action));
    });
  }

  app.post("/accounts", protectedRoute, async (req, res) => {
    const { id, name, balance, createdAt } = await ledger.createAccount(prisma, accountInput(req.body), req.userId);
    res.status(201).json({ id, name, balance: balance.toString(), currency: "UGX", createdAt });
  });

  app.get("/accounts/:id/balance", protectedRoute, async (req, res) => {
    const account = await ledger.customer(prisma, uuid(req.params.id), req.userId);
    res.json({ accountId: account.id, balance: account.balance.toString(), currency: "UGX" });
  });

  app.post("/transfers", protectedRoute, async (req, res) => {
    const keys = req.headersDistinct["idempotency-key"];
    if (keys?.length !== 1) malformed();
    const input = transferInput(req.body, keys[0]);
    res.status(201).json(receipt(await ledger.transfer(prisma, input, req.userId)));
  });

  app.get("/accounts/:id/transactions", protectedRoute, async (req, res) => {
    const accountId = uuid(req.params.id);
    const { rows, nextCursor } = await ledger.history(prisma, accountId, page(req.query), req.userId);
    res.json({ accountId, transactions: rows.map((row) => ({ ...receipt(row), kind: row.kind })), nextCursor });
  });

  app.use((req, res) => {
    res.status(404).json({ error: { code: "NOT_FOUND", message: "Route not found." } });
  });
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const { status, code, message } = publicError(error);
    res.status(status).json({ error: { code, message } });
  });
  return app;
}

module.exports = { createApp };
