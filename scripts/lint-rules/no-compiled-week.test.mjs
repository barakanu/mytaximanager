import rule from "./no-compiled-week.mjs";
import { ruleTester } from "./rule-tester.mjs";

const refused = [{ message: /weekInForce/ }];

ruleTester().run("no-compiled-week", rule, {
  valid: [
    "const week = await weekInForce(day);",
    "const days = dueWeekdays(week.kinds);",
    "const target = OPERATION.defaultDailyTarget;",
    "const { timeZone } = OPERATION;",
    "const days = terms.workingDays;",
  ],
  invalid: [
    { code: "workingDaysBetween(from, to, OPERATION.workingDays);", errors: refused },
    { code: "const days = OPERATION.workingDays.length;", errors: refused },
    { code: "const { workingDays } = OPERATION;", errors: refused },
  ],
});
