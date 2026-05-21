/**
 * Tests for <QuickActions />. Mocks `useNavigate` and asserts that
 * clicking each of the four buttons routes to the correct path with
 * the right query string.
 */

import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const navigate = vi.fn();
vi.mock("react-router-dom", () => ({
  useNavigate: () => navigate,
}));

import { QuickActions } from "./QuickActions";

describe("<QuickActions />", () => {
  it("routes each action button to the matching path", () => {
    render(<QuickActions />);

    fireEvent.click(screen.getByTestId("quick-add-income"));
    expect(navigate).toHaveBeenLastCalledWith("/transactions/new?kind=income");

    fireEvent.click(screen.getByTestId("quick-add-expense"));
    expect(navigate).toHaveBeenLastCalledWith("/transactions/new?kind=expense");

    fireEvent.click(screen.getByTestId("quick-scan-receipt"));
    expect(navigate).toHaveBeenLastCalledWith("/scan?mode=expense");

    fireEvent.click(screen.getByTestId("quick-scan-income"));
    expect(navigate).toHaveBeenLastCalledWith("/scan?mode=income");

    expect(navigate).toHaveBeenCalledTimes(4);
  });
});
