import { serve, servicePorts } from "@veilads/server";
import { startOracle } from "./service.ts";

serve("oracle", servicePorts().oracle, [await startOracle()]);
