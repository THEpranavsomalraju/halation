import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { InviteSomeone } from "./invite-someone";

describe("InviteSomeone before a press", () => {
  const html = renderToStaticMarkup(<InviteSomeone account="11111111-1111-4111-8111-111111111111" />);

  it("is one button and nothing else to press or read", () => {
    expect(html.match(/<button/g)).toHaveLength(1);
    expect(html.replace(/<[^>]*>/g, "")).toBe("Invite someone");
  });
});
