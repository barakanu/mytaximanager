import rule from "./tests-stub-env.mjs";
import { ruleTester } from "./rule-tester.mjs";

const tester = ruleTester();
const refused = [{ message: /vi\.stubEnv/ }];

tester.run("tests-stub-env", rule, {
  valid: [
    'vi.stubEnv("SMTP_HOST", "smtp.example.test");',
    'vi.stubEnv("STORAGE_BUCKET", undefined);',
    "const cost = process.env.MTM_SCRYPT_COST;",
    "const urls = resolveTestDatabaseUrls(process.env);",
    "const copy = { ...process.env, TZ: 'UTC' };",
    "if (process.env.CI === 'true') skip();",
  ],
  invalid: [
    { code: 'process.env.STORAGE_BUCKET = "mtm-test-photos";', errors: refused },
    { code: "process.env[name] = value;", errors: refused },
    { code: 'process.env.TZ ??= "UTC";', errors: refused },
    { code: "delete process.env.MTM_SCRYPT_COST;", errors: refused },
    { code: "delete process.env[name];", errors: refused },
    { code: "process.env = { ...saved };", errors: refused },
    { code: 'Object.assign(process.env, { TZ: "UTC" });', errors: refused },
    { code: 'Reflect.deleteProperty(process.env, "TZ");', errors: refused },
  ],
});
