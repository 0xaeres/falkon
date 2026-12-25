import { Suspense } from "react";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { LoadingMark } from "@/components/ui/primitives";
import AccountForm from "./account-form";

async function Entry() {
  await connection();
  if (!process.env.FALKON_BETA_PRODUCT) notFound();
  return <AccountForm />;
}
export default function AccountPage() {
  return <Suspense fallback={<LoadingMark label="Loading sign-in" />}><Entry /></Suspense>;
}
