import Link from "next/link";
import { PageBody, PageHeader } from "@/components/ui/page-header";
import { buttonClass, EmptyState } from "@/components/ui/states";

export default function NotFound() {
  return (
    <PageBody>
      <PageHeader title="Page not found" />
      <EmptyState
        title="This page does not exist"
        action={
          <Link href="/" className={buttonClass()}>
            Back to runs
          </Link>
        }
      >
        Check the address or go back to the run list.
      </EmptyState>
    </PageBody>
  );
}
