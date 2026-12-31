const { createApp } = require("./app");
const { developmentClient, verifyTarget } = require("./target");
const { requireEquity } = require("./ledger");

async function start() {
  const prisma = developmentClient();
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      await verifyTarget(tx);
      await requireEquity(tx);
    });
    const app = createApp({ prisma });
    const server = await new Promise((resolve, reject) => {
      const listener = app.listen(3000, "127.0.0.1", (error) => {
        if (error) reject(error);
        else resolve(listener);
      });
    });
    console.log("Simulated ledger listening on http://127.0.0.1:3000");
    function stop() {
      server.close(() => prisma.$disconnect().catch(() => { process.exitCode = 1; }));
    }
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  } catch (error) {
    await prisma.$disconnect();
    throw error;
  }
}

if (require.main === module) {
  start().catch(() => {
    console.error("Startup failed. Check the development target, equity account and local port.");
    process.exitCode = 1;
  });
}
