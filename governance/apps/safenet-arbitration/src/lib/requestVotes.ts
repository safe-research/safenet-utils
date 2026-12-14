import type SafeAppsSDK from "@safe-global/safe-apps-sdk"
import { type Address, decodeEventLog, encodeEventTopics, type Hex, type Log as ViemLog } from "viem"
import type { AppConfig } from "@/config/app"
import { sentinelOracleAbi } from "@/abi/sentinelOracleAbi"
import type { ArbitrationRequest } from "@/lib/arbitrationRequests"

// A sentinel's revealed vote on a request.
export type SentinelVote = {
  sentinel: Address
  approved: boolean
  bondAmount: bigint
  // Why the sentinel voted the way it did, e.g. the rule a denied transaction violates,
  // optionally followed by context (see `parseVoteReason`).
  reason: string
  blockNumber: number
  transactionHash: Hex
}

const RULE_ID = /^R-[0-9]+\.[0-9]+$/

// A revealed vote reason split into the rule it cites and the sentinel's free-text context. A denial's reason is
// the rule ID, optionally followed by "\n" and the context; an approval's whole reason is the context. A denial
// whose first line is not a rule ID (e.g. a hand-written reveal) is returned whole as `rule`, so it is shown as
// before. Context is untrusted third-party text: render it as plain text only.
export function parseVoteReason(approved: boolean, reason: string): { rule?: string; context?: string } {
  if (approved) {
    return reason === "" ? {} : { context: reason }
  }
  const newline = reason.indexOf("\n")
  const firstLine = newline === -1 ? reason : reason.slice(0, newline)
  if (!RULE_ID.test(firstLine)) {
    return reason === "" ? {} : { rule: reason }
  }
  const context = newline === -1 ? "" : reason.slice(newline + 1)
  return context === "" ? { rule: firstLine } : { rule: firstLine, context }
}

// The revealed votes on `request`, in reveal order. `SentinelOracle.reveal` only accepts reveals after
// `commitDeadline` and up to `revealDeadline`, so that window holds every `Revealed` event of the request.
export async function fetchRequestVotes(
  sdk: SafeAppsSDK,
  config: AppConfig,
  request: Pick<ArbitrationRequest, "requestId" | "commitDeadline" | "revealDeadline">,
): Promise<SentinelVote[]> {
  const logs = await sdk.eth.getPastLogs([
    {
      address: config.oracleAddress,
      fromBlock: Number(request.commitDeadline) + 1,
      toBlock: Number(request.revealDeadline),
      topics: encodeEventTopics({
        abi: sentinelOracleAbi,
        eventName: "Revealed",
        args: { requestId: request.requestId },
      }),
    },
  ])
  return logs.map((log) => {
    const { args } = decodeEventLog({
      abi: sentinelOracleAbi,
      eventName: "Revealed",
      topics: log.topics as ViemLog["topics"],
      data: log.data as Hex,
    })
    return {
      sentinel: args.sentinel,
      approved: args.approved,
      bondAmount: args.bondAmount,
      reason: args.reason,
      // The SDK passes the raw hex quantity through, despite its `number` type.
      blockNumber: Number(log.blockNumber),
      transactionHash: log.transactionHash as Hex,
    }
  })
}
