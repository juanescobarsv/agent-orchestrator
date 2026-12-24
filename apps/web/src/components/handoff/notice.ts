import { TEMPLATE_REGISTRY } from "@orchestrator/ai";

export const FALLBACK_NOTICE =
  "Synthetic data. Every name, figure and quote is invented for this demo.";

type Registry = Record<string, { spec: () => { notice: string } }>;

export function templateNotice(template: string, registry: Registry = TEMPLATE_REGISTRY): string {
  try {
    return registry[template]?.spec().notice ?? FALLBACK_NOTICE;
  } catch {
    return FALLBACK_NOTICE;
  }
}
