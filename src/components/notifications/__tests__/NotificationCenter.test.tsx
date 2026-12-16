import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { NotificationCenter } from "../NotificationCenter";

vi.mock("@/contexts/NotificationContext", () => ({
  useNotifications: () => ({ notifications: [], unreadCount: 0, isConnected: true }),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string) => key === "notifications.title" ? "Notifications" : key,
  }),
}));

describe("NotificationCenter", () => {
  it("keeps an accessible bell name with no unread notifications", () => {
    render(
      <MemoryRouter>
        <NotificationCenter />
      </MemoryRouter>,
    );
    expect(screen.getByRole("button", { name: "Notifications" })).toBeInTheDocument();
  });
});
