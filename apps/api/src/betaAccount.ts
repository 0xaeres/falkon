// Local operator command. Only a digest of an issued registration code is stored.
import { prisma } from "@falkon/db";
import { issueCode } from "./beta";
const [action, email] = process.argv.slice(2);
try {
  if (action === "invite" && !email) console.log(await issueCode(prisma, new Date(Date.now() + 24 * 60 * 60 * 1000)));
  else if (action === "id" && email) {
    const user = await prisma.user.findUniqueOrThrow({ where: { email: email.toLowerCase() }, select: { id: true } });
    console.log(user.id);
  } else throw Error("Usage: beta-account invite | beta-account id <email>");
} finally { await prisma.$disconnect(); }
