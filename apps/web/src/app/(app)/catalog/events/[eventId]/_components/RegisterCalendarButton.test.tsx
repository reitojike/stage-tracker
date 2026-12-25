import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { registerCalendar } from "@/lib/actions/registerCalendar";
import { RegisterCalendarButton } from "./RegisterCalendarButton";

vi.mock("@/lib/actions/registerCalendar", () => ({
  registerCalendar: vi.fn(),
}));
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

it.each([
  ["success", "登録しました"],
  ["missing", "未登録"],
  ["failed", "登録を確認できませんでした"],
] as const)(
  "送信中は二重送信を防ぎ、結果 %s を一時表示する",
  async (result, text) => {
    vi.useFakeTimers();
    const pending = Promise.withResolvers<typeof result>();
    vi.mocked(registerCalendar)
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce("success");
    render(<RegisterCalendarButton occurrenceId="one" />);
    const button = screen.getByRole("button", { name: "参加する" });
    fireEvent.click(button);
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(registerCalendar).toHaveBeenCalledExactlyOnceWith("one");
    await act(async () => pending.resolve(result));
    expect(button).toBeEnabled();
    expect(screen.getByRole("status")).toHaveTextContent(text);
    act(() => {
      vi.advanceTimersByTime(8000);
    });
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    await act(async () => {
      fireEvent.click(button);
    });
    expect(registerCalendar).toHaveBeenCalledTimes(2);
  },
);
