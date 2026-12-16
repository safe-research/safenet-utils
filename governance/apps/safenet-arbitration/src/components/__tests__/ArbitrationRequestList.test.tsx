import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { encodeRuling } from "@/lib/rulings"
import { RequestState } from "@/abi/sentinelOracleAbi"
import { formatTimestamp } from "@/lib/format"
import {
  blockTimestamp,
  CONFIG,
  CONSENSUS,
  disputeLog,
  mockOracleSdk,
  proposalLog,
  requestId,
  revealedLog,
  SAFE_TRANSACTION,
} from "@/__tests__/mock-sentinel-oracle"
import { renderWithQueryClient } from "@/__tests__/render"
import { ArbitrationRequestList } from "@/components/ArbitrationRequestList"

const PAGED_CONFIG = { ...CONFIG, logBlockRange: 100 }

const SENTINEL = "0x6D081448c04d9ef7cf8EcF54207B1931ecc25312"

describe("ArbitrationRequestList", () => {
  // The sentinel list is fetched from `CONFIG.sentinelInfoUrl` whenever a request's votes are shown.
  const fetchSentinelInfo = vi.fn(async () => Response.json([{ address: SENTINEL, label: "Candide" }]))

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchSentinelInfo)
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it("lists requests awaiting arbitration", async () => {
    const { sdk } = mockOracleSdk([disputeLog("DisputeTriggered", requestId(0xabc))], {
      [requestId(0xabc)]: {
        state: RequestState.FROZEN,
        sponsor: "0x2222222222222222222222222222222222222222",
        approve: 3,
        deny: 2,
        deadline: 123n,
      },
    })

    renderWithQueryClient(<ArbitrationRequestList sdk={sdk} config={CONFIG} />)

    expect(screen.getByText("Loading arbitration requests…")).toBeDefined()
    const row = (await screen.findByTitle(requestId(0xabc))).closest("tr")!
    expect(row.textContent).toContain("3 / 2")
    expect(
      within(row).getByTitle(`block 123, estimated ${new Date(blockTimestamp(123) * 1000).toISOString()}`),
    ).toBeDefined()
    // Disputed in block 1 of the mocked chain; the local time is shown, the UTC time and block on hover.
    expect(within(row).getByTitle(`Block 1, ${new Date(blockTimestamp(1) * 1000).toISOString()}`).textContent).toBe(
      formatTimestamp(blockTimestamp(1)),
    )
  })

  it("shows how far away the ruling deadline is, relative to the latest block", async () => {
    // The mocked chain is at block 100, with 5 second blocks.
    const { sdk } = mockOracleSdk(
      [disputeLog("DisputeTriggered", requestId(1)), disputeLog("DisputeTriggered", requestId(2))],
      {
        [requestId(1)]: { state: RequestState.FROZEN, deadline: 100n + 720n },
        [requestId(2)]: { state: RequestState.FROZEN, deadline: 40n },
      },
    )
    renderWithQueryClient(<ArbitrationRequestList sdk={sdk} config={CONFIG} />)
    const relative = (value: number, unit: Intl.RelativeTimeFormatUnit) =>
      `(${new Intl.RelativeTimeFormat(undefined, { numeric: "auto" }).format(value, unit)})`

    const upcoming = within((await screen.findByTitle(requestId(1))).closest("tr")!).getByText(relative(1, "hour"))
    expect(upcoming.className).not.toContain("text-danger")
    const passed = within(screen.getByTitle(requestId(2)).closest("tr")!).getByText(relative(-5, "minute"))
    expect(passed.className).toContain("text-danger")
  })

  it("shows an empty state", async () => {
    const { sdk } = mockOracleSdk([], {})

    renderWithQueryClient(<ArbitrationRequestList sdk={sdk} config={CONFIG} />)

    expect(await screen.findByText("No requests are awaiting arbitration in the searched blocks.")).toBeDefined()
  })

  it("shows errors and recovers on refresh", async () => {
    const { sdk, getPastLogs } = mockOracleSdk([], {})
    getPastLogs.mockRejectedValueOnce(new Error("rpc unavailable"))

    renderWithQueryClient(<ArbitrationRequestList sdk={sdk} config={CONFIG} />)

    expect(await screen.findByText("Failed to load arbitration requests: rpc unavailable")).toBeDefined()
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }))
    expect(await screen.findByText("No requests are awaiting arbitration in the searched blocks.")).toBeDefined()
  })

  it("loads older blocks on demand", async () => {
    const { sdk } = mockOracleSdk(
      [disputeLog("DisputeTriggered", requestId(1), 850), disputeLog("DisputeTriggered", requestId(2), 950)],
      {
        [requestId(1)]: { state: RequestState.FROZEN },
        [requestId(2)]: { state: RequestState.FROZEN },
      },
      1000,
    )

    renderWithQueryClient(<ArbitrationRequestList sdk={sdk} config={PAGED_CONFIG} />)

    expect(await screen.findByTitle(requestId(2))).toBeDefined()
    expect(screen.queryByTitle(requestId(1))).toBeNull()
    expect(screen.getByText("Searched back to block 901")).toBeDefined()

    fireEvent.click(screen.getByRole("button", { name: "Load older" }))
    expect(await screen.findByText("Searched back to block 801")).toBeDefined()
    // Newest first: the older page's request is appended below.
    const rows = screen.getAllByRole("row").slice(1)
    expect(rows.map((row) => row.querySelector("td")?.title)).toEqual([requestId(2), requestId(1)])
  })

  it("stops offering older blocks at genesis", async () => {
    const { sdk } = mockOracleSdk([], {}, 50)

    renderWithQueryClient(<ArbitrationRequestList sdk={sdk} config={PAGED_CONFIG} />)

    expect(await screen.findByText("Searched back to block 0")).toBeDefined()
    expect(screen.queryByRole("button", { name: "Load older" })).toBeNull()
  })

  describe("request details", () => {
    it("shows the actions only for the expanded request", async () => {
      const { sdk } = mockOracleSdk(
        [disputeLog("DisputeTriggered", requestId(1)), disputeLog("DisputeTriggered", requestId(2))],
        {
          [requestId(1)]: { state: RequestState.FROZEN },
          [requestId(2)]: { state: RequestState.FROZEN },
        },
      )
      renderWithQueryClient(<ArbitrationRequestList sdk={sdk} config={CONFIG} />)
      const row = async (n: number) => (await screen.findByTitle(requestId(n))).closest("tr")!
      // Details are rendered in the row directly below the request's own row.
      const detailsOf = async (n: number) => (await row(n)).nextElementSibling as HTMLElement | null

      expect(screen.queryByRole("button", { name: "Secure" })).toBeNull()

      fireEvent.click(await row(2))
      expect((await row(2)).getAttribute("aria-expanded")).toBe("true")
      expect(within((await detailsOf(2))!).getByRole("button", { name: "Secure" })).toBeDefined()

      // Expanding another request collapses the first.
      fireEvent.click(await row(1))
      expect(screen.getAllByRole("button", { name: "Secure" })).toHaveLength(1)
      expect(within((await detailsOf(1))!).getByRole("button", { name: "Secure" })).toBeDefined()
      expect((await row(2)).getAttribute("aria-expanded")).toBe("false")

      fireEvent.click(await row(1))
      expect(screen.queryByRole("button", { name: "Secure" })).toBeNull()
    })

    it("toggles from the keyboard", async () => {
      const { sdk } = mockOracleSdk([disputeLog("DisputeTriggered", requestId(1))], {
        [requestId(1)]: { state: RequestState.FROZEN },
      })
      renderWithQueryClient(<ArbitrationRequestList sdk={sdk} config={CONFIG} />)
      const row = (await screen.findByTitle(requestId(1))).closest("tr")!

      fireEvent.keyDown(row, { key: "Enter" })
      expect(screen.getByRole("button", { name: "Secure" })).toBeDefined()
      fireEvent.keyDown(row, { key: " " })
      expect(screen.queryByRole("button", { name: "Secure" })).toBeNull()
    })
  })

  describe("proposed transaction", () => {
    function details() {
      return within(screen.getByRole("region", { name: "Proposed transaction" }))
    }

    it("shows the transaction the request was posted for", async () => {
      const { id, log } = proposalLog()
      const { sdk } = mockOracleSdk([disputeLog("DisputeTriggered", id), log], {
        [id]: { state: RequestState.FROZEN },
      })
      renderWithQueryClient(<ArbitrationRequestList sdk={sdk} config={CONFIG} />)

      fireEvent.click(await screen.findByTitle(id))

      expect(await screen.findByRole("region", { name: "Proposed transaction" })).toBeDefined()
      expect(details().getByText(SAFE_TRANSACTION.safe)).toBeDefined()
      expect(details().getByText(SAFE_TRANSACTION.to)).toBeDefined()
      expect(details().getByText("1234 wei")).toBeDefined()
      expect(details().getByText("DelegateCall")).toBeDefined()
      expect(details().getByText("0xdeadbeef")).toBeDefined()
      expect(details().getByText("42")).toBeDefined()
    })

    it("shows when the transaction was proposed and the request must be ruled on", async () => {
      // `proposalLog` proposes in block 1; the mocked chain is at block 100, with 5 second blocks.
      const { id, log } = proposalLog()
      const { sdk } = mockOracleSdk([disputeLog("DisputeTriggered", id), log], {
        [id]: { state: RequestState.FROZEN, deadline: 300n },
      })
      renderWithQueryClient(<ArbitrationRequestList sdk={sdk} config={CONFIG} />)

      fireEvent.click(await screen.findByTitle(id))
      await screen.findByRole("region", { name: "Proposed transaction" })

      const value = (label: string) => details().getByText(label).nextElementSibling!.textContent
      expect(value("Proposed in")).toContain(`block 1 · ${formatTimestamp(blockTimestamp(1))}`)
      expect(value("Rule by")).toBe(`block 300 · ~${formatTimestamp(blockTimestamp(300))}`)
    })

    it("shows the request's sponsor", async () => {
      const sponsor = "0x2222222222222222222222222222222222222222"
      const { id, log } = proposalLog()
      const { sdk } = mockOracleSdk([disputeLog("DisputeTriggered", id), log], {
        [id]: { state: RequestState.FROZEN, sponsor },
      })
      renderWithQueryClient(<ArbitrationRequestList sdk={sdk} config={CONFIG} />)

      // Only in the details, not in the list row.
      const row = (await screen.findByTitle(id)).closest("tr")!
      expect(row.textContent).not.toContain("0x2222")
      fireEvent.click(row)

      expect(await screen.findByRole("region", { name: "Proposed transaction" })).toBeDefined()
      expect(details().getByText(sponsor)).toBeDefined()
    })

    it("links the Safe transaction to the Safenet Explorer", async () => {
      const { id, log } = proposalLog()
      const { sdk } = mockOracleSdk([disputeLog("DisputeTriggered", id), log], {
        [id]: { state: RequestState.FROZEN },
      })
      renderWithQueryClient(<ArbitrationRequestList sdk={sdk} config={CONFIG} />)

      fireEvent.click(await screen.findByTitle(id))

      const link = await screen.findByRole("link", { name: "View transaction" })
      expect(link.getAttribute("href")).toBe(
        `${CONFIG.explorerUrl}/#/safeTx?safeTxHash=0x${"5a".repeat(32)}&chainId=${SAFE_TRANSACTION.chainId}`,
      )
    })

    it("says so when no matching proposal is found", async () => {
      const { sdk } = mockOracleSdk([disputeLog("DisputeTriggered", requestId(1))], {
        [requestId(1)]: { state: RequestState.FROZEN },
      })
      renderWithQueryClient(<ArbitrationRequestList sdk={sdk} config={CONFIG} />)

      fireEvent.click(await screen.findByTitle(requestId(1)))

      expect(await screen.findByText("No proposal matching this request was found.")).toBeDefined()
      // Rulings don't depend on the proposal details.
      expect(screen.getByRole("button", { name: "Secure" })).toBeDefined()
    })

    it("shows errors loading the proposal", async () => {
      const { sdk, failNextLogsOf } = mockOracleSdk([disputeLog("DisputeTriggered", requestId(1))], {
        [requestId(1)]: { state: RequestState.FROZEN },
      })
      renderWithQueryClient(<ArbitrationRequestList sdk={sdk} config={CONFIG} />)
      await screen.findByTitle(requestId(1))
      failNextLogsOf(CONSENSUS, new Error("rpc unavailable"))

      fireEvent.click(screen.getByTitle(requestId(1)))

      expect(await screen.findByText("Failed to load proposed transaction: rpc unavailable")).toBeDefined()
    })
  })

  describe("sentinel votes", () => {
    const OTHER = "0x3333333333333333333333333333333333333333"

    async function renderVotes() {
      const id = requestId(1)
      const { sdk } = mockOracleSdk(
        [disputeLog("DisputeTriggered", id), revealedLog(id, SENTINEL, false, "R-4.2"), revealedLog(id, OTHER, true)],
        { [id]: { state: RequestState.FROZEN } },
      )
      renderWithQueryClient(<ArbitrationRequestList sdk={sdk} config={CONFIG} />)
      fireEvent.click(await screen.findByTitle(id))
      return within(await screen.findByRole("region", { name: "Sentinel votes" }))
    }

    it("shows the block each vote was revealed in", async () => {
      const votes = await renderVotes()

      // Block numbers come back from the RPC as hex quantities, but are shown in decimal.
      expect(votes.getAllByTitle("Revealed in block 15")).toHaveLength(2)
    })

    it("shows each sentinel's vote", async () => {
      const votes = await renderVotes()
      const rowOf = (sentinel: string) => votes.getByText(sentinel).closest("tr")!.textContent

      expect(rowOf(SENTINEL)).toContain("Insecure")
      expect(rowOf(OTHER)).toContain("Secure")
    })

    it("shows a denial's rule linked to the Charter and its context as plain text", async () => {
      const id = requestId(1)
      const context = "Flagged <b>by</b> https://example.com\nsecond line"
      const { sdk } = mockOracleSdk(
        [
          disputeLog("DisputeTriggered", id),
          revealedLog(id, SENTINEL, false, `R-4.6\n${context}`),
          revealedLog(id, OTHER, true, "Matches precedent\nline two"),
        ],
        { [id]: { state: RequestState.FROZEN } },
      )
      renderWithQueryClient(<ArbitrationRequestList sdk={sdk} config={CONFIG} />)
      fireEvent.click(await screen.findByTitle(id))
      const votes = within(await screen.findByRole("region", { name: "Sentinel votes" }))

      const rule = votes.getByRole("link", { name: "R-4.6" })
      expect(rule.getAttribute("href")).toContain("#r-46--")
      const denial = votes.getByText(SENTINEL).closest("tr")!
      expect(denial.textContent).toContain(context)
      expect(denial.querySelector("p")?.className).toContain("whitespace-pre-wrap")
      expect(denial.querySelector("b")).toBeNull()
      expect(votes.queryByRole("link", { name: /example\.com/ })).toBeNull()
      const approval = votes.getByText(OTHER).closest("tr")!
      expect(approval.textContent).toContain("Matches precedent\nline two")
      expect(votes.getByText(/Matches precedent/).closest("a")).toBeNull()
    })

    it("shows legacy free text and empty reasons as before", async () => {
      const id = requestId(1)
      const { sdk } = mockOracleSdk(
        [
          disputeLog("DisputeTriggered", id),
          revealedLog(id, SENTINEL, false, "looks like phishing"),
          revealedLog(id, OTHER, true),
        ],
        { [id]: { state: RequestState.FROZEN } },
      )
      renderWithQueryClient(<ArbitrationRequestList sdk={sdk} config={CONFIG} />)
      fireEvent.click(await screen.findByTitle(id))
      const votes = within(await screen.findByRole("region", { name: "Sentinel votes" }))

      expect(votes.getByRole("link", { name: "looks like phishing" })).toBeDefined()
      expect(votes.getByText(OTHER).closest("tr")!.textContent).toContain("No reason given")
    })

    it("names sentinels from the sentinel list", async () => {
      const votes = await renderVotes()

      expect(await votes.findByText("Candide")).toBeDefined()
      expect(fetchSentinelInfo).toHaveBeenCalledWith(CONFIG.sentinelInfoUrl)
      // Sentinels missing from the list are still shown by address.
      expect(votes.getByText(OTHER)).toBeDefined()
    })

    it("silently falls back to addresses when the sentinel list fails to load", async () => {
      fetchSentinelInfo.mockResolvedValueOnce(new Response("", { status: 503 }))
      const votes = await renderVotes()

      await waitFor(() => expect(fetchSentinelInfo).toHaveBeenCalled())
      // Let the failed request settle before checking nothing was shown for it.
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(votes.getByText(SENTINEL)).toBeDefined()
      expect(votes.queryByText("Candide")).toBeNull()
      expect(votes.queryByText(/unavailable|HTTP 503/)).toBeNull()
    })
  })

  describe("rulings", () => {
    async function renderFrozenRequest() {
      const mock = mockOracleSdk([disputeLog("DisputeTriggered", requestId(0xabc))], {
        [requestId(0xabc)]: { state: RequestState.FROZEN },
      })
      renderWithQueryClient(<ArbitrationRequestList sdk={mock.sdk} config={CONFIG} />)
      fireEvent.click(await screen.findByTitle(requestId(0xabc)))
      return mock
    }

    function enterRationale(text: string) {
      fireEvent.change(screen.getByLabelText("Rationale (recorded on-chain)"), { target: { value: text } })
    }

    it.each([
      ["Secure", "approve"],
      ["Insecure", "deny"],
      ["Out of scope", "outOfScope"],
    ] as const)("queues a %s ruling with its rationale", async (label, ruling) => {
      const { send } = await renderFrozenRequest()

      fireEvent.click(screen.getByRole("button", { name: label }))
      expect(screen.getByRole("heading", { name: `Ruling: ${label}` })).toBeDefined()
      enterRationale("  Sentinels were right.  ")
      fireEvent.click(screen.getByRole("button", { name: "Submit to Safe" }))

      expect(await screen.findByText(/Ruling queued in Safe\{Wallet\}/)).toBeDefined()
      expect(send).toHaveBeenCalledWith({
        txs: [
          {
            to: CONFIG.oracleAddress,
            value: "0",
            data: encodeRuling(requestId(0xabc), ruling, "Sentinels were right."),
          },
        ],
      })
    })

    it("requires a rationale", async () => {
      await renderFrozenRequest()

      fireEvent.click(screen.getByRole("button", { name: "Secure" }))
      const submit = screen.getByRole("button", { name: "Submit to Safe" }) as HTMLButtonElement
      expect(submit.disabled).toBe(true)
      enterRationale("   ")
      expect(submit.disabled).toBe(true)
      enterRationale("ok")
      expect(submit.disabled).toBe(false)
    })

    it("shows a rejected proposal and allows retrying", async () => {
      const { send } = await renderFrozenRequest()
      send.mockRejectedValueOnce(new Error("Transaction was rejected"))

      fireEvent.click(screen.getByRole("button", { name: "Insecure" }))
      enterRationale("no")
      fireEvent.click(screen.getByRole("button", { name: "Submit to Safe" }))

      expect(await screen.findByText("Failed to submit ruling: Transaction was rejected")).toBeDefined()
      fireEvent.click(screen.getByRole("button", { name: "Submit to Safe" }))
      expect(await screen.findByText(/Ruling queued in Safe\{Wallet\}/)).toBeDefined()
    })

    it("closes the form on cancel", async () => {
      const { send } = await renderFrozenRequest()

      fireEvent.click(screen.getByRole("button", { name: "Secure" }))
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }))

      expect(screen.queryByLabelText("Rationale (recorded on-chain)")).toBeNull()
      expect(send).not.toHaveBeenCalled()
    })
  })
})
