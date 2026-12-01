import { PageBody } from "@/components/ui/page-header";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <PageBody>
      <Skeleton label="Loading page title" className="h-8 w-40" />
      <Skeleton label="Loading run timing" className="h-20" />
      <Skeleton label="Loading waterfall" className="h-72" />
      <Skeleton label="Loading attempts" className="h-64" />
    </PageBody>
  );
}
