import rule from "./no-location-navigation.mjs";
import { ruleTester } from "./rule-tester.mjs";

const errors = 1;

ruleTester().run("no-location-navigation", rule, {
  valid: [
    `router.push("/today");`,
    `redirect("/sign-in");`,
    `const here = window.location.href;`,
    `const path = location.pathname;`,
    `Object.assign(target, source);`,
  ],
  invalid: [
    { code: `location.assign("/today");`, errors },
    { code: `window.location.assign(next);`, errors },
    { code: `location.href = "/today";`, errors },
    { code: `globalThis.location.href = destination;`, errors },
  ],
});
