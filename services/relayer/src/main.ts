import { serve, servicePorts } from "@veilads/server";
import { relayerRouter } from "./service.ts";

serve("relayer", servicePorts().relayer, [relayerRouter()]);
