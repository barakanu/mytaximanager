import rule from "./route-casts.mjs";
import { ruleTester } from "./rule-tester.mjs";

const refused = [{ message: /lib\/routes\.ts/ }];

ruleTester({ jsx: true }).run("no-route-casts", rule, {
  valid: [
    { name: "another cast", code: "const a = b as string;" },
    { name: "a Route annotation", code: "const a: Route = '/today';" },
    {
      name: "a builder's return type",
      code: "function f(): Route { return hrefWith('/tasks', {}); }",
    },
  ],
  invalid: [
    { name: "a cast", code: "const a = `/fleet/${id}` as Route;", errors: refused },
    {
      name: "a cast in JSX",
      code: "const a = <Link href={`/tasks/${id}` as Route} />;",
      errors: refused,
    },
    { name: "a cast through unknown", code: "const a = x as unknown as Route;", errors: refused },
    {
      name: "a cast to a typed route",
      code: "const a = y as Route<`/fleet/${string}`>;",
      errors: refused,
    },
  ],
});

// The angle-bracket spelling exists only where JSX does not.
ruleTester().run("no-route-casts, without JSX", rule, {
  valid: [],
  invalid: [{ code: "const a = <Route>`/fleet/${id}`;", errors: refused }],
});
