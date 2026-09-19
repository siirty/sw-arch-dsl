import { Service as Worker, create } from "./service.js";
import type { Result } from "./service.js";
import { readFile } from "node:fs";
import defaultCheck from "./default.js";

export { Service } from "./service.js";

export function start(value: string): Result {
  readFile;
  defaultCheck(value);
  return create(new Worker(), value);
}
