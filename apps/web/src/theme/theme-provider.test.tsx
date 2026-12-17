import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { ThemeProvider, useTheme } from "./theme-provider";

function Probe() {
  const { theme, setTheme } = useTheme();
  return (
    <>
      <p data-testid="theme">{theme}</p>
      <button type="button" onClick={() => setTheme("dark")}>
        dark
      </button>
      <button type="button" onClick={() => setTheme("light")}>
        light
      </button>
    </>
  );
}

afterEach(() => document.documentElement.classList.remove("dark"));

describe("theme provider", () => {
  it("choosing dark adds the dark class on <html> and stores sp.theme", async () => {
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "dark" }));
    expect(document.documentElement).toHaveClass("dark");
    expect(localStorage.getItem("sp.theme")).toBe("dark");
    await userEvent.click(screen.getByRole("button", { name: "light" }));
    expect(document.documentElement).not.toHaveClass("dark");
    expect(localStorage.getItem("sp.theme")).toBe("light");
  });

  it("reads sp.theme on mount", () => {
    localStorage.setItem("sp.theme", "light");
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>,
    );
    expect(screen.getByTestId("theme")).toHaveTextContent("light");
    expect(document.documentElement).not.toHaveClass("dark");
  });

  it("defaults to the system scheme", () => {
    const original = window.matchMedia;
    window.matchMedia = (query: string) =>
      ({ ...original(query), matches: query.includes("dark") }) as MediaQueryList;
    try {
      render(
        <ThemeProvider>
          <Probe />
        </ThemeProvider>,
      );
      expect(screen.getByTestId("theme")).toHaveTextContent("system");
      expect(document.documentElement).toHaveClass("dark");
    } finally {
      window.matchMedia = original;
    }
  });
});
