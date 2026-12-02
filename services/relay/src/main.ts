import { serve, servicePorts } from "@veilads/server";
import { relayRouter } from "./service.ts";

serve("relay", servicePorts().relay, [relayRouter()]);
