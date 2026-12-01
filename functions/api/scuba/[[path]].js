// Every /api/scuba/* request (accounts, Google sign in, comments, Dive Log).
// The logic lives in functions/_scuba.js.
import { handle } from "../../_scuba.js";

export const onRequest = handle;
