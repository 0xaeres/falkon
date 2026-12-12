import { Suspense, type ReactNode } from "react";
import { WorkspaceShell } from "@/components/layout/workspace-shell";
import { notFound, redirect } from "next/navigation";
import { headers } from "next/headers";
import { engineProduct, SignInRequired } from "@/lib/api/engine";
import { LoadingMark } from "@/components/ui/primitives";
type Props = { children: ReactNode; params: Promise<{ productId: string }> };
async function Workspace({ children, params }: Props) {
  const { productId } = await params;
  const beta = process.env.FALKON_BETA_PRODUCT !== undefined;
  const tester = beta && (await headers()).get("x-falkon-beta-operator") === "0";
  const noticePending = tester && (await headers()).get("x-falkon-beta-notice") !== "1";
  const initialProduct = (await engineProduct(productId).catch((e) => {
    if (e instanceof SignInRequired) redirect("/account");
    throw e;
  })) ?? notFound();
  return (
    <WorkspaceShell
      key={productId}
      beta={beta}
      tester={tester}
      noticePending={noticePending}
      productId={productId}
      initialProduct={initialProduct}
    >
      {children}
    </WorkspaceShell>
  );
}
export default function ProductLayout(props: Props) {
  return (
    <Suspense fallback={<LoadingMark />}>
      <Workspace {...props} />
    </Suspense>
  );
}
