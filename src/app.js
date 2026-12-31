const express = require("express");
const ledger = require("./ledger");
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
  app.use(authRouter(prisma));
  app.use(express.json({ limit: "16kb" }));

  app.post("/accounts", async (req, res) => {
    const { id, name, balance, createdAt } = await ledger.createAccount(prisma, accountInput(req.body));
    res.status(201).json({ id, name, balance: balance.toString(), currency: "UGX", createdAt });
  });

  app.get("/accounts/:id/balance", async (req, res) => {
    const account = await ledger.customer(prisma, uuid(req.params.id));
    res.json({ accountId: account.id, balance: account.balance.toString(), currency: "UGX" });
  });

  app.post("/transfers", async (req, res) => {
    const keys = req.headersDistinct["idempotency-key"];
    if (keys?.length !== 1) malformed();
    const input = transferInput(req.body, keys[0]);
    res.status(201).json(receipt(await ledger.transfer(prisma, input)));
  });

  app.get("/accounts/:id/transactions", async (req, res) => {
    const accountId = uuid(req.params.id);
    const { rows, nextCursor } = await ledger.history(prisma, accountId, page(req.query));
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
