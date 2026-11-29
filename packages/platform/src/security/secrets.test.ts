import { scryptSync } from "node:crypto";
import { argon2Verify } from "hash-wasm";
import type * as HashWasm from "hash-wasm";
import { describe, expect, it, vi } from "vitest";
import {
  CredentialCheckFailed,
  DEFAULT_ARGON2ID_PARAMETERS,
  DEFAULT_SCRYPT_PARAMETERS,
  assertSecretConfiguration,
  currentArgon2idParameters,
  currentScryptParameters,
  decoyDigest,
  hashSecret,
  needsRehash,
  verifySecret,
} from "./secrets";

vi.mock("hash-wasm", async (importOriginal) => {
  const actual = await importOriginal<typeof HashWasm>();
  return {
    ...actual,
    argon2Verify: vi.fn(actual.argon2Verify),
  };
});

/** Unpadded base64, as the PHC string format writes salt and hash. */
const b64 = (bytes: Buffer) => bytes.toString("base64").replace(/=+$/, "");

const SALT = b64(Buffer.alloc(16, 7));
const HASH32 = b64(Buffer.alloc(32, 9));
const HASH64 = b64(Buffer.alloc(64, 9));

describe("hashSecret / verifySecret", () => {
  it("accepts the original secret and rejects another", async () => {
    vi.stubEnv("MTM_ARGON2_MEMORY_KIB", "1024");
    const stored = await hashSecret("correct horse battery");
    expect(stored.startsWith("$argon2id$")).toBe(true);
    expect(await verifySecret("correct horse battery", stored)).toBe(true);
    expect(await verifySecret("wrong", stored)).toBe(false);
  });

  it("uses a unique salt per hash", async () => {
    vi.stubEnv("MTM_ARGON2_MEMORY_KIB", "1024");
    const a = await hashSecret("same");
    const b = await hashSecret("same");
    expect(a).not.toBe(b);
    expect(await verifySecret("same", a)).toBe(true);
    expect(await verifySecret("same", b)).toBe(true);
  });

  it.each([
    ["not a digest at all", "not-a-hash"],
    [
      "the format this application wrote before Argon2id without a dollar",
      `scrypt$N=65536,r=8,p=1$${"0".repeat(32)}$${"0".repeat(128)}`,
    ],
    ["another algorithm", `$argon2i$v=19$m=65536,t=3,p=4$${SALT}$${HASH32}`],
    ["a missing argon2 parameter", `$argon2id$v=19$m=65536,t=3$${SALT}$${HASH32}`],
    ["a sixth segment", `$argon2id$v=19$m=65536,t=3,p=1$${SALT}$${HASH32}$${HASH32}`],
    ["a zero memory", `$argon2id$v=19$m=0,t=3,p=1$${SALT}$${HASH32}`],
    ["a cost no machine here allocates", `$argon2id$v=19$m=2097152,t=3,p=1$${SALT}$${HASH32}`],
    ["padded base64", `$argon2id$v=19$m=65536,t=3,p=1$${SALT}==$${HASH32}`],
    [
      "a salt shorter than the one drawn",
      `$argon2id$v=19$m=65536,t=3,p=1$${b64(Buffer.alloc(8))}$${HASH32}`,
    ],
    ["a hash of another length", `$argon2id$v=19$m=65536,t=3,p=1$${SALT}$${b64(Buffer.alloc(16))}`],
  ])("refuses %s without throwing", async (_, stored) => {
    expect(await verifySecret("x", stored)).toBe(false);
    expect(needsRehash(stored)).toBe(true);
  });

  it("throws rather than answering 'wrong' when a legacy scrypt derivation cannot run", async () => {
    const corrupt = `$scrypt$ln=16,r=1,p=1$${SALT}$${HASH64}`;
    await expect(verifySecret("x", corrupt)).rejects.toBeInstanceOf(CredentialCheckFailed);
  });

  it.each([
    [
      "scrypt parameters that would allocate too much memory",
      `$scrypt$ln=24,r=8,p=1$${SALT}$${HASH64}`,
    ],
    ["scrypt parallelisation beyond the cap", `$scrypt$ln=10,r=8,p=17$${SALT}$${HASH64}`],
    [
      "a scrypt salt shorter than the one drawn",
      `$scrypt$ln=10,r=8,p=1$${b64(Buffer.alloc(8))}$${HASH64}`,
    ],
  ])("refuses %s without throwing", async (_, stored) => {
    expect(await verifySecret("x", stored)).toBe(false);
    expect(needsRehash(stored)).toBe(true);
  });

  it("throws rather than answering 'wrong' when Argon2id verification cannot run", async () => {
    vi.stubEnv("MTM_ARGON2_MEMORY_KIB", "1024");
    const stored = await hashSecret("correct");
    vi.mocked(argon2Verify).mockRejectedValueOnce(new Error("wasm fault"));
    await expect(verifySecret("correct", stored)).rejects.toBeInstanceOf(CredentialCheckFailed);
  });
});

describe("the stored digest is a PHC Argon2id string that records how it was made", () => {
  it("names its algorithm and parameters, and carries a 16-byte salt and a 32-byte hash", async () => {
    vi.stubEnv("MTM_ARGON2_MEMORY_KIB", "1024");
    const stored = await hashSecret("secret");
    const [empty, algorithm, version, parameters, salt, hash, ...rest] = stored.split("$");
    expect([empty, algorithm, version, rest]).toEqual(["", "argon2id", "v=19", []]);
    expect(parameters).toBe("m=1024,t=3,p=1");
    expect(Buffer.from(salt ?? "", "base64")).toHaveLength(16);
    expect(Buffer.from(hash ?? "", "base64")).toHaveLength(32);
  });

  it("still verifies a legacy scrypt digest and asks for it to be re-stored", async () => {
    const salt = Buffer.from("a salt of sixteen");
    const hash = scryptSync("portable", salt, 64, { N: 2 ** 10, r: 8, p: 1 });
    const stored = `$scrypt$ln=10,r=8,p=1$${b64(salt)}$${b64(hash)}`;
    expect(await verifySecret("portable", stored)).toBe(true);
    expect(await verifySecret("portablE", stored)).toBe(false);
    expect(needsRehash(stored)).toBe(true);
  });

  it("verifies a digest made at a lower memory cost, and asks for it to be re-stored", async () => {
    vi.stubEnv("MTM_ARGON2_MEMORY_KIB", "512");
    const cheap = await hashSecret("portable");
    expect(cheap.startsWith("$argon2id$v=19$m=512,t=3,p=1$")).toBe(true);

    // Suite default (and the deployment floor when unset) is higher than 512.
    vi.stubEnv("MTM_ARGON2_MEMORY_KIB", "1024");
    expect(await verifySecret("portable", cheap)).toBe(true);
    expect(needsRehash(cheap)).toBe(true);
  });

  it("does not ask for a rehash of a current digest", async () => {
    vi.stubEnv("MTM_ARGON2_MEMORY_KIB", String(DEFAULT_ARGON2ID_PARAMETERS.memoryKib));
    expect(needsRehash(await hashSecret("current"))).toBe(false);
  });
});

describe("currentArgon2idParameters", () => {
  it("uses the compiled factor when nothing is configured", () => {
    expect(currentArgon2idParameters({})).toEqual(DEFAULT_ARGON2ID_PARAMETERS);
    expect(currentArgon2idParameters({ MTM_ARGON2_MEMORY_KIB: "" })).toEqual(
      DEFAULT_ARGON2ID_PARAMETERS,
    );
  });

  it("lets the environment lower the memory, never raise it", () => {
    expect(currentArgon2idParameters({ MTM_ARGON2_MEMORY_KIB: "1024" })).toEqual({
      ...DEFAULT_ARGON2ID_PARAMETERS,
      memoryKib: 1024,
    });
    expect(() => currentArgon2idParameters({ MTM_ARGON2_MEMORY_KIB: "131072" })).toThrow(
      /between 8 and 65536/,
    );
  });

  it.each(["not a number", "0", "4.5", "-3", "1e1", "7"])(
    "refuses %s rather than guessing",
    (value) => {
      expect(() => currentArgon2idParameters({ MTM_ARGON2_MEMORY_KIB: value })).toThrow(
        /MTM_ARGON2_MEMORY_KIB/,
      );
    },
  );
});

describe("currentScryptParameters (legacy digests only)", () => {
  it("uses the compiled factor when nothing is configured", () => {
    expect(currentScryptParameters({})).toEqual(DEFAULT_SCRYPT_PARAMETERS);
  });

  it("lets the environment lower the factor, never raise it", () => {
    expect(currentScryptParameters({ MTM_SCRYPT_COST: "12" })).toEqual({
      ...DEFAULT_SCRYPT_PARAMETERS,
      ln: 12,
    });
  });
});

describe("assertSecretConfiguration", () => {
  it("stops a process at start on a malformed cost, and lets a sound one through", () => {
    expect(() => assertSecretConfiguration({ MTM_ARGON2_MEMORY_KIB: "fast" })).toThrow(
      /MTM_ARGON2_MEMORY_KIB/,
    );
    expect(() => assertSecretConfiguration({ MTM_ARGON2_MEMORY_KIB: "1024" })).not.toThrow();
    expect(() => assertSecretConfiguration({ MTM_SCRYPT_COST: "fast" })).toThrow(/MTM_SCRYPT_COST/);
    expect(() => assertSecretConfiguration({})).not.toThrow();
  });
});

describe("decoyDigest", () => {
  it("is well formed, matches nothing, and costs what a real verify costs", async () => {
    vi.stubEnv("MTM_ARGON2_MEMORY_KIB", "1024");
    const decoy = decoyDigest();
    expect(decoy.startsWith("$argon2id$v=19$m=1024,t=3,p=1$")).toBe(true);
    expect(needsRehash(decoy)).toBe(false);
    expect(await verifySecret("anything", decoy)).toBe(false);
  });
});
