import Link from "next/link";
import { CalmPage } from "@/components/ui/calm";
import { Button } from "@/components/ui/button";
export default function NotFound() {
  return (
    <CalmPage title="Page not found" sentence="This page does not exist in Falkon.">
      <Button asChild className="justify-self-start self-start">
        <Link href="/">Go to Ask</Link>
      </Button>
    </CalmPage>
  );
}
