import { PageBody } from "@/components/ui/page-header";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <PageBody>
      <Skeleton label="Loading page title" className="h-8 w-40" />
      <Skeleton label="Loading checkpoint" className="h-64" />
      <Skeleton label="Loading editor" className="h-40" />
      <Skeleton label="Loading attempts" className="h-32" />
    </PageBody>
  );
}
