// Local operator command: print a user id for FALKON_BETA_OPERATOR_ID.
import { prisma } from "@falkon/db";
const [action, email] = process.argv.slice(2);
try {
  if (action === "id" && email) {
    const user = await prisma.user.findUniqueOrThrow({ where: { email: email.toLowerCase() }, select: { id: true } });
    console.log(user.id);
  } else throw Error("Usage: beta-account id <email>");
} finally { await prisma.$disconnect(); }
