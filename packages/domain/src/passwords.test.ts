import { describe, expect, it } from "vitest";
import { passwordIsGuessable } from "./passwords";

describe("passwordIsGuessable", () => {
  it("accepts a phrase that is not a word, a walk or an identifier", () => {
    expect(passwordIsGuessable("correct-horse-battery")).toBe(false);
    expect(passwordIsGuessable("a-password-of-my-own")).toBe(false);
    expect(passwordIsGuessable("long-enough-password")).toBe(false);
    expect(passwordIsGuessable("changeme-local-only")).toBe(false);
    expect(passwordIsGuessable("9081726354")).toBe(false);
  });

  it("refuses a listed word, however it is padded or capitalised", () => {
    expect(passwordIsGuessable("motdepasse!")).toBe(true);
    expect(passwordIsGuessable("Mot de passe")).toBe(true);
    expect(passwordIsGuessable("Azerty-2024")).toBe(true);
    expect(passwordIsGuessable("2024azerty")).toBe(true);
    expect(passwordIsGuessable("passw0rd99")).toBe(true);
    expect(passwordIsGuessable("mytaximanager")).toBe(true);
  });

  it("finds the word behind any run of digits at either end", () => {
    expect(passwordIsGuessable("2024azerty2024")).toBe(true);
    expect(passwordIsGuessable(`${"9".repeat(190)}azerty`)).toBe(true);
    expect(passwordIsGuessable(`azerty${"1".repeat(190)}`)).toBe(true);
    // Digits inside the word are not at an end: the letters alone still match.
    expect(passwordIsGuessable("aze12rty")).toBe(true);
  });

  it("refuses a keyboard walk and its reverse, and a character held down", () => {
    expect(passwordIsGuessable("azertyuiop")).toBe(true);
    expect(passwordIsGuessable("poiuytreza")).toBe(true);
    expect(passwordIsGuessable("abcdefghij")).toBe(true);
    expect(passwordIsGuessable("wxcvbn1234")).toBe(true);
    expect(passwordIsGuessable("aaaaaaaaaa")).toBe(true);
    expect(passwordIsGuessable("abcabcabcabc")).toBe(true);
  });

  it("refuses a password built from the account's own handle or address", () => {
    expect(passwordIsGuessable("curie-stays-1", ["curie"])).toBe(true);
    expect(passwordIsGuessable("ada1234567", ["ada"])).toBe(true);
    expect(passwordIsGuessable("grace9999999", ["grace@example.com"])).toBe(true);
    expect(passwordIsGuessable("art-and-more", ["art", null, undefined])).toBe(false);
  });

  it("treats a short or symbol-only password as guessable", () => {
    expect(passwordIsGuessable("short")).toBe(true);
    expect(passwordIsGuessable("!!!!!!!!!!!!")).toBe(true);
  });
});
