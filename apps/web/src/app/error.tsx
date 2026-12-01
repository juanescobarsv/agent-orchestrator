"use client";

import { PageBody, PageHeader } from "@/components/ui/page-header";
import { buttonClass, ErrorState } from "@/components/ui/states";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <PageBody>
      <PageHeader title="Something went wrong" />
      <ErrorState
        title="Could not load this page"
        action={
          <button type="button" onClick={reset} className={buttonClass()}>
            Try again
          </button>
        }
      >
        The database may be unavailable. Try again in a moment.
      </ErrorState>
    </PageBody>
  );
}
