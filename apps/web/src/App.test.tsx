import React from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import App from "./App";
import { SafeHtml, TrustPill } from "./components/ui";

beforeEach(() => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ detail: "Auth required" }), { status: 401 }))
  );
  localStorage.clear();
  document.documentElement.classList.remove("dark");
});

describe("HiredoT Web App (Gate 6)", () => {
  it("renders AuthPage with stacked brand logo and switches theme Light/Dark", async () => {
    render(<App />);
    await waitFor(() => {
      expect(screen.getByAltText("HiredoT — Hired On Time")).toBeInTheDocument();
    });
    const toggle = screen.getByLabelText("Toggle theme");
    fireEvent.click(toggle);
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    fireEvent.click(toggle);
    expect(document.documentElement.classList.contains("dark")).toBe(false);
  });

  it("sanitizes untrusted external HTML via DOMPurify", () => {
    const { container } = render(
      <SafeHtml html={"<p>Safe JD</p><img src=x onerror=\"alert(1)\"><script>evil()</script>"} />
    );
    expect(container.querySelector("script")).toBeNull();
    expect(container.innerHTML).not.toContain("onerror");
    expect(container.textContent).toContain("Safe JD");
  });

  it("renders Fresh <2h gold pill and Live pill", () => {
    render(
      <div>
        <TrustPill label="Fresh · <2h" />
        <TrustPill label="Live · verified 12m ago" />
      </div>
    );
    expect(screen.getByText("Fresh · <2h")).toHaveClass("bg-goldSoft");
    expect(screen.getByText("Live · verified 12m ago")).toHaveClass("text-statusLive");
  });
});
