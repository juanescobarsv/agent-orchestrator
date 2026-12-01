import marketDemo from "../../recordings/market-demo.json";
import marketDemoDrop from "../../recordings/market-demo.edit-drop-last-claim.json";
import marketDemoQualify from "../../recordings/market-demo.edit-qualify-first-claim.json";
import vendorBudgetStop from "../../recordings/vendor-budget-stop.json";
import vendorDemo from "../../recordings/vendor-demo.json";
import {
  latestRecordingDate,
  mergeRecordings,
  recordingFileSchema,
  type RecordingFile,
} from "./recording-files";
import type { Recordings } from "./providers/replay";

export const RECORDING_FILES: readonly RecordingFile[] = [
  marketDemo,
  marketDemoDrop,
  marketDemoQualify,
  vendorBudgetStop,
  vendorDemo,
].map((file) => recordingFileSchema.parse(file));

let merged: Recordings | undefined;
export const loadRecordings = (): Recordings => (merged ??= mergeRecordings(RECORDING_FILES));
export const recordingDate = (): string | null => latestRecordingDate(RECORDING_FILES);
