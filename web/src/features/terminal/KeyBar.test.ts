import { describe, expect, it } from "vitest";
import { ctrlChord } from "./KeyBar";

describe("ctrlChord", () => {
  it("maps letters to control characters", () => {
    expect(ctrlChord("c")).toBe("\x03");
    expect(ctrlChord("C")).toBe("\x03");
    expect(ctrlChord("a")).toBe("\x01");
    expect(ctrlChord("z")).toBe("\x1a");
  });

  it("ignores anything that isn't a single letter", () => {
    expect(ctrlChord("Enter")).toBeNull();
    expect(ctrlChord("1")).toBeNull();
  });
});
