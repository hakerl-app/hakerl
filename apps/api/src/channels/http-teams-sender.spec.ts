import { afterEach, describe, expect, it, vi } from "vitest";

import { HttpTeamsSender } from "./http-teams-sender.js";
import { SendFailure } from "./senders.js";
import { lineOf, teamsCard } from "./teams-card.js";

// The sender for Teams (D10) with fetch replaced: no request leaves the test.

const URL = "https://prod-1.westeurope.logic.azure.com/workflows/abc/triggers/manual/paths/invoke";

afterEach(() => {
  vi.unstubAllGlobals();
});

const answer = (status: number) => {
  const fetch = vi.fn(() => Promise.resolve(new Response(null, { status })));
  vi.stubGlobal("fetch", fetch);
  return fetch;
};

describe("HttpTeamsSender (D10)", () => {
  it("posts the card as JSON, refuses redirects and waits 10 s at most", async () => {
    const fetch = answer(202);
    await new HttpTeamsSender().post(URL, { type: "message" });
    expect(fetch).toHaveBeenCalledWith(
      URL,
      expect.objectContaining({
        method: "POST",
        body: '{"type":"message"}',
        redirect: "error",
        signal: expect.any(AbortSignal) as AbortSignal,
      }),
    );
  });

  it("tries again on 429 and 5xx, and gives up on another 4xx", async () => {
    const sender = new HttpTeamsSender();
    for (const [status, final] of [
      [429, false],
      [503, false],
      [400, true],
      [404, true],
    ] as const) {
      answer(status);
      await expect(sender.post(URL, {})).rejects.toEqual(
        new SendFailure(`teams ${String(status)}`, final),
      );
    }
  });

  it("reaches no address that is not a Teams workflow", async () => {
    const fetch = answer(200);
    await expect(new HttpTeamsSender().post("https://10.0.0.1/x", {})).rejects.toBeInstanceOf(
      SendFailure,
    );
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("the card (D10)", () => {
  it("shows what users wrote as written, never as a link", () => {
    expect(
      lineOf(
        {
          type: "TASK_DONE",
          title: "[Klick](https://boese.example) *fett*",
          due: null,
          actorName: null,
        },
        "de",
      ),
    ).toBe("Erledigt: „\\[Klick\\]\\(https://boese.example\\) \\*fett\\*“");
  });

  it("has no button without the address of the app", () => {
    const card = teamsCard({ projectName: "P", language: "de", lines: [], link: null }) as {
      attachments: { content: Record<string, unknown> }[];
    };
    expect(card.attachments[0]?.content["actions"]).toBeUndefined();
    expect(card.attachments[0]?.content["version"]).toBe("1.4");
  });
});
