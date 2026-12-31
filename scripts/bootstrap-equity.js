const { developmentClient } = require("../src/target");
const { bootstrapEquity } = require("../src/ledger");

async function main() {
  if (process.argv.length !== 2) throw new Error("No arguments expected");
  const prisma = developmentClient();
  try {
    await bootstrapEquity(prisma);
    console.log("Verified a single opening equity account in ledger_dev.");
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch(() => {
    console.error("Opening equity initialization failed. Check the development target and account state.");
    process.exitCode = 1;
  });
}
