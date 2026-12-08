import { describe, expect, it } from "vitest";
import { withTimeout } from "../../src/utils/promise.js";

describe("withTimeout", () => {
  it("resolves when the operation finishes inside the budget", async () => {
    await expect(withTimeout(Promise.resolve("ok"), 1_000, "too slow")).resolves.toBe("ok");
  });

  it("rejects when the operation outlives the budget", async () => {
    const never = new Promise<string>(() => undefined);
    await expect(withTimeout(never, 10, "too slow")).rejects.toThrow("too slow");
  });

  it("propagates the operation's own failure", async () => {
    await expect(withTimeout(Promise.reject(new Error("boom")), 1_000, "too slow")).rejects.toThrow(
      "boom",
    );
  });

  it("still observes an operation that fails after the timeout", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      let rejectLater!: (error: Error) => void;
      const slow = new Promise<string>((_resolve, reject) => {
        rejectLater = reject;
      });
      await expect(withTimeout(slow, 5, "too slow")).rejects.toThrow("too slow");
      rejectLater(new Error("late failure"));
      await new Promise((resolve) => setTimeout(resolve, 25));
      expect(unhandled).toHaveLength(0);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });
});
