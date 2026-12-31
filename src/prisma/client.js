const { registerHooks } = require("node:module");
const { pathToFileURL } = require("node:url");
const { PrismaPg } = require("@prisma/adapter-pg");

// Prisma generates ESM TypeScript inside this CommonJS project. Use Node 24's
// native loader just for the generated modules during the synchronous import.
function loadGeneratedClient() {
  const root = new URL("../generated/prisma/", pathToFileURL(__filename)).href;
  const previous = Object.getOwnPropertyDescriptor(globalThis, "__dirname");
  const hook = registerHooks({
    load(url, context, nextLoad) {
      if (url.startsWith(root) && url.endsWith(".ts")) {
        return nextLoad(url, { ...context, format: "module-typescript" });
      }
      return nextLoad(url, context);
    },
  });
  try {
    return require("../generated/prisma/client.ts");
  } finally {
    hook.deregister();
    // The generated entry point sets this global as a side effect.
    if (previous) Object.defineProperty(globalThis, "__dirname", previous);
    else delete globalThis.__dirname;
  }
}

const { PrismaClient } = loadGeneratedClient();

function createPrisma(connectionString) {
  if (typeof connectionString !== "string" || !connectionString.trim()) {
    throw new Error("An explicit database connection string is required");
  }
  // Keep timestamptz results in UTC before the adapter normalizes their offsets.
  const adapter = new PrismaPg({ connectionString, options: "-c timezone=UTC" });
  return new PrismaClient({ adapter });
}

module.exports = { createPrisma };
