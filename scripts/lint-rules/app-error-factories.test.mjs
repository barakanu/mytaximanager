import rule from "./app-error-factories.mjs";
import { ruleTester } from "./rule-tester.mjs";

const tester = ruleTester();

tester.run("app-error-factories", rule, {
  valid: [
    'throw notFound("task.one");',
    'throw conflict("sync.mutationReused", "used");',
    "if (error instanceof AppError) throw error;",
    "class Refusal extends DomainRefusal {}",
    "const error = new Error('programming error');",
  ],
  invalid: [
    {
      code: 'throw new AppError({ code: "CONFLICT", status: 429, messageKey: "k", message: "m" });',
      errors: [{ message: /factory of @mtm\/domain\/errors/ }],
    },
    {
      code: "class Busy extends AppError {}",
      errors: [{ message: /second constructor/ }],
    },
    {
      code: "const Busy = class extends AppError {};",
      errors: [{ message: /second constructor/ }],
    },
  ],
});
