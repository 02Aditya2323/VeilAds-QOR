import { serve, servicePorts } from "@veilads/server";
import { startBidder } from "./service.ts";

serve("bidder", servicePorts().bidder, [await startBidder()]);
