export type PayloadIssue = { path: string; message: string };

type SafeParse = (value: unknown) => {
  success: boolean;
  error?: { issues: { path: PropertyKey[]; message: string }[] };
};

export function validatePayload(text: string, safeParse: SafeParse): PayloadIssue[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return [{ path: "", message: "Not valid JSON." }];
  }
  const result = safeParse(value);
  if (result.success) return [];
  return (result.error?.issues ?? []).map((i) => ({
    path: i.path.map(String).join("."),
    message: i.message,
  }));
}
