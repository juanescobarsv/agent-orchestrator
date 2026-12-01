import { PageBody } from "@/components/ui/page-header";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <PageBody>
      <Skeleton label="Loading page title" className="h-8 w-40" />
      <Skeleton label="Loading notice" className="h-10" />
      <Skeleton label="Loading findings" className="h-96" />
    </PageBody>
  );
}
