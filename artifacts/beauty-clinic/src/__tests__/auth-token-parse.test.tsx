import { describe, it, expect, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { AuthProvider, useAuth } from "@/hooks/use-auth";

function b64url(obj: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function Who() {
  const { user } = useAuth();
  return <div data-testid="who">{user ? `${user.username}|${user.role}` : "none"}</div>;
}

describe("login token", () => {
  beforeEach(() => localStorage.clear());

  it("keeps a user whose username is Persian (base64url + UTF-8 payload)", () => {
    // «دکتر یاری» encodes to base64url with "-" / "_" — plain atob used to reject it and log the user out
    const payload = { sub: 7, username: "دکتر یاری", role: "staff", permissions: ["patients"] };
    const token = `x.${b64url(payload)}.y`;
    expect(/[-_]/.test(token.split(".")[1])).toBe(true);
    localStorage.setItem("clinic_auth_token", token);
    render(
      <AuthProvider>
        <Who />
      </AuthProvider>,
    );
    expect(screen.getByTestId("who").textContent).toBe("دکتر یاری|staff");
    expect(localStorage.getItem("clinic_auth_token")).toBe(token);
  });
});
