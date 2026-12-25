export type RejectionCode =
  "invalid_status" | "invalid_task" | "invalid_payload" | "not_found" | "conflict" | "edit_limit";

export class RunRejection extends Error {
  constructor(
    readonly code: RejectionCode,
    message: string,
  ) {
    super(message);
    this.name = "RunRejection";
  }
}
