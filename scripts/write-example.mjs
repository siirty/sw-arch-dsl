import { writeFile } from "node:fs/promises";
import { invitationModel } from "../dist/examples/invitation-flow.ir.js";
import { serializeModel } from "../dist/src/index.js";

await writeFile(new URL("../examples/invitation-flow.ir.json", import.meta.url), serializeModel(invitationModel));
