import { vi } from "vitest";
import "@testing-library/react";

/**
 * jsdom does not implement object URLs. Provide deterministic, spyable
 * stand-ins so tests can assert create/revoke pairing. Call history is
 * reset in each test's beforeEach.
 */
if (!window.URL.createObjectURL) {
  window.URL.createObjectURL = vi.fn(() => {
    const calls = (window.URL.createObjectURL as ReturnType<typeof vi.fn>).mock.calls.length;
    return `blob:mock-object-url-${calls}`;
  });
}

if (!window.URL.revokeObjectURL) {
  window.URL.revokeObjectURL = vi.fn();
}
