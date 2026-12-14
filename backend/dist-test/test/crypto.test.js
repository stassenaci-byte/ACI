import assert from "node:assert/strict";
import test from "node:test";
import { constantTimeEqual, decryptSecret, encryptSecret, hashPasswordPbkdf2, sha256Base64Url, sha256Hex, verifyPasswordPbkdf2, } from "../src/security/crypto.js";
import { createTestEncryptionKeyBase64 } from "./helpers/sqliteD1.js";
test("AES-256-GCM encrypts and decrypts OAuth secrets cleanly", async () => {
    const key = createTestEncryptionKeyBase64();
    const secret = "1//0gFakeRefreshTokenValueForUnitTestOnly";
    const encrypted = await encryptSecret(secret, key);
    assert.notEqual(encrypted.ciphertext, secret);
    assert.ok(encrypted.iv.length > 0);
    const decrypted = await decryptSecret(encrypted, key);
    assert.equal(decrypted, secret);
});
test("AES-256-GCM rejects tampered ciphertext or wrong key", async () => {
    const key = createTestEncryptionKeyBase64();
    const wrongKey = Buffer.alloc(32, 9).toString("base64");
    const encrypted = await encryptSecret("sensitive-token", key);
    await assert.rejects(() => decryptSecret(encrypted, wrongKey));
    const tamperedBytes = Buffer.from(encrypted.ciphertext, "base64");
    tamperedBytes[0] = (tamperedBytes[0] ^ 0xff) & 0xff;
    await assert.rejects(() => decryptSecret({ ciphertext: tamperedBytes.toString("base64"), iv: encrypted.iv }, key));
});
test("PBKDF2 password hashing verifies matching password and rejects wrong password", async () => {
    const { hash, salt } = await hashPasswordPbkdf2("correct-horse-battery-staple");
    assert.equal(await verifyPasswordPbkdf2("correct-horse-battery-staple", hash, salt), true);
    assert.equal(await verifyPasswordPbkdf2("wrong-password", hash, salt), false);
});
test("SHA-256 helpers and constantTimeEqual behave deterministically", async () => {
    const hex = await sha256Hex("aci-test");
    assert.equal(hex.length, 64);
    const b64u = await sha256Base64Url("verifier");
    assert.ok(!b64u.includes("=") && !b64u.includes("+") && !b64u.includes("/"));
    assert.equal(constantTimeEqual("abc123", "abc123"), true);
    assert.equal(constantTimeEqual("abc123", "abc124"), false);
    assert.equal(constantTimeEqual("abc", "abcd"), false);
});
//# sourceMappingURL=crypto.test.js.map