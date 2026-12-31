// Manual loopback listener for the Stage 5 collection. Prepare fixtures first.
import { once } from "node:events";
import { createApp } from "../src/app.js";
import { createPrisma } from "../src/prisma/client.js";
import { verifyTarget } from "../src/target.js";
import { requireEquity } from "../src/ledger.js";
import { configureHttp, pins, testUrl } from "../test/stage5-target.mjs";

async function start() {
  configureHttp();
  process.env.APP_ORIGIN = "http://127.0.0.1:3001";
  const prisma = createPrisma(testUrl());
  try {
    const legacy = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      await verifyTarget(tx, pins);
      await requireEquity(tx);
      return tx.account.findFirst({
        where: { kind: "CUSTOMER", ownership: null },
        select: { id: true },
        orderBy: { id: "asc" },
      });
    });
    if (!legacy) throw new Error("Missing unassigned fixture");
    const server = createApp({ prisma }).listen(3001, "127.0.0.1");
    await once(server, "listening");
    console.log("Stage 5 ledger_test listening on http://127.0.0.1:3001");
    console.log("legacyAccountId=" + legacy.id);
    const stop = () => server.close(() => prisma.$disconnect().catch(() => { process.exitCode = 1; }));
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  } catch (error) {
    await prisma.$disconnect();
    throw error;
  }
}

start().catch(() => {
  console.error("Stage 5 listener blocked. Check approval, test identity, fixtures and port 3001.");
  process.exitCode = 1;
});
