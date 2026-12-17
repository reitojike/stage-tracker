import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import AppShellLayout from "./layout";

const mocks = vi.hoisted(() => ({
  createSupabaseServerClient: vi.fn(),
  resolveMyPageAppBarIdentity: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: mocks.createSupabaseServerClient,
}));

vi.mock("./_lib/app-bar-identity", () => ({
  resolveMyPageAppBarIdentity: mocks.resolveMyPageAppBarIdentity,
}));

vi.mock("@stage-tracker/ui", () => ({
  AppShell: (props: { children: React.ReactNode }) =>
    React.createElement(
      "div",
      {
        "data-testid": "app-shell",
      },
      props.children,
    ),
}));

describe("authenticated AppShell layout", () => {
  const supabase = { marker: "authenticated-client" };

  beforeEach(() => {
    mocks.createSupabaseServerClient.mockReset();
    mocks.resolveMyPageAppBarIdentity.mockReset();
    mocks.createSupabaseServerClient.mockResolvedValue(supabase);
    mocks.resolveMyPageAppBarIdentity.mockResolvedValue({
      myPageHref: "/mypage",
      myPageInitial: "A",
    });
  });

  it("renders content in the authenticated shell", async () => {
    const ui = await AppShellLayout({ children: <p>content</p> });
    render(ui);

    expect(mocks.resolveMyPageAppBarIdentity).toHaveBeenCalledWith(supabase);
    expect(screen.getByText("content")).toBeInTheDocument();
  });
});
