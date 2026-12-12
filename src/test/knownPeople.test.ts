/**
 * A ClickUp people field holds emails. The task modal names them from staff first, then from the
 * names ClickUp reports on the task (assignees, creator, comment authors), for teammates with no
 * Verdanote login.
 */
import { describe, expect, it } from "vitest";
import { knownPeople, peopleText } from "@/lib/taskFields";

describe("knownPeople and peopleText", () => {
  it("names staff first, then ClickUp people, matching emails in any case", () => {
    const people = knownPeople(
      [{ name: "Sam Strategist", email: "sam@example.test" }],
      [
        { username: "Sam From ClickUp", email: "SAM@example.test" },
        { name: "Mariah Dougherty", email: "mariah@example.test" },
        { username: "Denzel Adame", email: "denzel@example.test" },
        null,
        { username: "no-email" },
        { name: "only@example.test", email: "only@example.test" },
      ],
    );
    expect(people).toEqual([
      { name: "Sam Strategist", email: "sam@example.test" },
      { name: "Mariah Dougherty", email: "mariah@example.test" },
      { name: "Denzel Adame", email: "denzel@example.test" },
    ]);
    expect(peopleText("Mariah@example.test, sam@example.test, only@example.test", people)).toBe(
      "Mariah Dougherty, Sam Strategist, only@example.test",
    );
  });

  it("skips a staff row whose name is only its email", () => {
    expect(knownPeople([{ name: "x@example.test", email: "x@example.test" }], [{ username: "X Person", email: "x@example.test" }])).toEqual([
      { name: "X Person", email: "x@example.test" },
    ]);
  });
});
