import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import AccountForm from "./account-form";

async function Entry() {
  await connection();
  if (!process.env.FALKON_BETA_PRODUCT) notFound();
  return <AccountForm />;
}
export default function AccountPage() {
  return <Suspense><Entry /></Suspense>;
}
