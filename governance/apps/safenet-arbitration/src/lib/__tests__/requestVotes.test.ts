import { describe, expect, it } from "vitest"
import { parseVoteReason } from "@/lib/requestVotes"

describe("parseVoteReason", () => {
  it("reads a bare rule from a denial", () => {
    expect(parseVoteReason(false, "R-4.6")).toEqual({ rule: "R-4.6" })
  })

  it("splits a denial into rule and context", () => {
    expect(parseVoteReason(false, "R-4.6\nKnown drainer")).toEqual({ rule: "R-4.6", context: "Known drainer" })
  })

  it("keeps all lines of the context", () => {
    expect(parseVoteReason(false, "R-4.6\nline one\n\nline three\n")).toEqual({
      rule: "R-4.6",
      context: "line one\n\nline three\n",
    })
  })

  it("treats the whole reason of an approval as context", () => {
    expect(parseVoteReason(true, "Checked against precedent 12")).toEqual({ context: "Checked against precedent 12" })
    expect(parseVoteReason(true, "R-4.6\nnot a rule")).toEqual({ context: "R-4.6\nnot a rule" })
  })

  it("keeps legacy free text of a denial whole", () => {
    expect(parseVoteReason(false, "looks like phishing\nsecond")).toEqual({ rule: "looks like phishing\nsecond" })
    expect(parseVoteReason(false, "R-4.6 extra\nctx")).toEqual({ rule: "R-4.6 extra\nctx" })
  })

  it("has neither rule nor context for an empty reason", () => {
    expect(parseVoteReason(false, "")).toEqual({})
    expect(parseVoteReason(true, "")).toEqual({})
  })
})
