import "i18next";

import type { defaultNS, resources } from "./index";

// German is the reference language: keys are typed from de.json.
declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: typeof defaultNS;
    resources: (typeof resources)["de"];
  }
}
