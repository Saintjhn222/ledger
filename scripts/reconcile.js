const { developmentClient, verifyTarget } = require("../src/target");
const { reconcile } = require("../src/ledger");

async function main() {
  if (process.argv.length !== 2) throw new Error("No arguments expected");
  const prisma = developmentClient();
  try {
    const result = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      await verifyTarget(tx);
      return reconcile(tx);
    });
    console.log(JSON.stringify(result));
    if (!result.ok) process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch(() => {
    console.error("Reconciliation failed. Check the development target and database state.");
    process.exitCode = 1;
  });
}
