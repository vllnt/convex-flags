import { Flags } from "../../src/client/index.js";

import { components } from "./_generated/api.js";

/**
 * Host-app wrappers. The host owns auth: in a real app you would resolve and
 * check identity here before calling the management methods.
 */
export const flags = new Flags(components.flags);
